import { visitEvidence } from "./provenance";
import { mergeExports } from "./merge-exports";
import { App, normalizePath } from "obsidian";
import { CSVParseError, parseExportCSV } from "./csv-parser";
import { isDateKeyword, resolveDateKeyword } from "./date-resolver";
import {
	dateLookupPaths,
	exportFolderMaxDepth,
	ExportFolderGranularity,
	joinVaultPath,
	normalizeVaultFolder,
} from "./export-layout";
import { GPXParseError, parseGPX } from "./gpx-parser";
import { isGeoJSONCollection, parseGeoJSON } from "./geojson-parser";
import { MarkdownParseError, parseExportMarkdown } from "./markdown-parser";
import { googleTimelineKind, parseGoogleTimeline } from "./google-timeline-parser";
import { isOverlandJSON, parseOverland } from "./overland-parser";
import { isOwnTracksJSON, parseOwnTracks } from "./owntracks-parser";
import { ExportShape, LocationPoint, SkippedSource, Visit } from "./types";
import { parseOutings } from "./outing-parser";

export interface SourceResolutionSettings {
	exportsFolder?: string;
	exportFilenamePattern?: string;
	exportDateFormat?: string;
	exportFolderGranularity?: ExportFolderGranularity;
	exportFolderCustomPathTemplate?: string;
}

export class DataLoadError extends Error {
	constructor(message: string, readonly source: string) {
		super(message);
		this.name = "DataLoadError";
	}
}

function isFiniteNumber(v: unknown): v is number {
	return typeof v === "number" && Number.isFinite(v);
}

function coerceVisit(raw: unknown): Visit | null {
	if (!raw || typeof raw !== "object") return null;
	const r = raw as Record<string, unknown>;
	if (!isFiniteNumber(r.latitude) || !isFiniteNumber(r.longitude)) return null;
	if (typeof r.arrivedAt !== "string") return null;
	return {
		...visitEvidence(r),
		latitude: r.latitude,
		longitude: r.longitude,
		arrivedAt: r.arrivedAt,
		departedAt: typeof r.departedAt === "string" ? r.departedAt : null,
		durationMinutes: isFiniteNumber(r.durationMinutes) ? r.durationMinutes : null,
		locationName: typeof r.locationName === "string" ? r.locationName : null,
		address: typeof r.address === "string" ? r.address : null,
		notes: typeof r.notes === "string" ? r.notes : null,
		source: typeof r.source === "string" ? r.source : null,
		confirmationStatus: typeof r.confirmationStatus === "string" ? r.confirmationStatus : null,
	};
}

function coercePoint(raw: unknown): LocationPoint | null {
	if (!raw || typeof raw !== "object") return null;
	const r = raw as Record<string, unknown>;
	if (!isFiniteNumber(r.latitude) || !isFiniteNumber(r.longitude)) return null;
	if (typeof r.timestamp !== "string") return null;
	return {
		latitude: r.latitude,
		longitude: r.longitude,
		timestamp: r.timestamp,
		timestampUnix: isFiniteNumber(r.timestampUnix) ? r.timestampUnix : undefined,
		altitude: isFiniteNumber(r.altitude) ? r.altitude : null,
		speed: isFiniteNumber(r.speed) ? r.speed : null,
		course: isFiniteNumber(r.course) ? r.course : null,
		horizontalAccuracy: isFiniteNumber(r.horizontalAccuracy) ? r.horizontalAccuracy : null,
		verticalAccuracy: isFiniteNumber(r.verticalAccuracy) ? r.verticalAccuracy : null,
		isOutlier: typeof r.isOutlier === "boolean" ? r.isOutlier : false,
	};
}

function parseJSONExport(raw: string, path: string): ExportShape {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		throw new DataLoadError(`Invalid JSON: ${msg}`, path);
	}

	if (!parsed || typeof parsed !== "object") {
		throw new DataLoadError("Export must be a JSON object", path);
	}

	if (isGeoJSONCollection(parsed)) return parseGeoJSON(parsed);
	if ((parsed as Record<string, unknown>).type === "FeatureCollection") {
		throw new DataLoadError("GeoJSON FeatureCollection requires a features array.", path);
	}

	// Format sniffing: OwnTracks, Overland, or standard iso.me JSON
	if (isOwnTracksJSON(parsed)) {
		return { ...parseOwnTracks(parsed as unknown[]), detectedFormat: "owntracks" };
	}

	if (isOverlandJSON(parsed)) {
		return { ...parseOverland(parsed as Record<string, unknown>), detectedFormat: "overland" };
	}

	if (googleTimelineKind(parsed)) {
		try {
			return parseGoogleTimeline(parsed);
		} catch (e) {
			throw new DataLoadError(e instanceof Error ? e.message : String(e), path);
		}
	}

	const root = parsed as Record<string, unknown>;
	const visitsRaw = Array.isArray(root.visits) ? root.visits : null;
	const pointsRaw = Array.isArray(root.points) ? root.points : null;
	const outingsRaw = Array.isArray(root.outings) ? root.outings : null;

	if (!visitsRaw && !pointsRaw && !outingsRaw) {
		throw new DataLoadError(
			"Export contains no `visits`, `points`, or `outings` arrays, and does not match Whereday GeoJSON, Google Timeline, OwnTracks or Overland format.",
			path,
		);
	}

	const visits = visitsRaw
		? visitsRaw.map(coerceVisit).filter((v): v is Visit => v !== null)
		: null;
	const points = pointsRaw
		? pointsRaw.map(coercePoint).filter((p): p is LocationPoint => p !== null)
		: null;

	return {
		visits,
		points,
		exportDate: typeof root.exportDate === "string" ? root.exportDate : undefined,
		outings: outingsRaw ? parseOutings(outingsRaw) : undefined,
		detectedFormat: outingsRaw ? "whereday-outings" : "iso-me-json",
	};
}

function detectFormat(path: string): "gpx" | "json" | "csv" | "markdown" {
	const lower = path.toLowerCase();
	if (lower.endsWith(".gpx")) return "gpx";
	if (lower.endsWith(".csv")) return "csv";
	if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
	return "json";
}

const SUPPORTED_EXTENSIONS = [".json", ".geojson", ".csv", ".md", ".markdown", ".gpx"];

function hasSupportedExtension(path: string): boolean {
	const lower = path.toLowerCase();
	return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function splitDirAndName(path: string): { dir: string; name: string } {
	const idx = path.lastIndexOf("/");
	if (idx < 0) return { dir: "", name: path };
	return { dir: path.slice(0, idx), name: path.slice(idx + 1) };
}

const MAX_EXPLICIT_GLOB_DEPTH = 8;

interface SourceGroup {
	paths: string[];
	alternatives: boolean;
}

interface ResolvedSource {
	path: string;
	/** Turned up by a folder, glob or date search rather than named in the block. */
	found: boolean;
}

interface ExpandSourceOptions {
	noMatchAsEmpty?: boolean;
	missingFileAsEmpty?: boolean;
}

function hasGlob(path: string): boolean {
	return path.includes("*") || path.includes("?");
}

function globToRegExp(pattern: string): RegExp {
	let out = "^";
	for (let i = 0; i < pattern.length; i++) {
		const ch = pattern[i];
		if (ch === "*" && pattern[i + 1] === "*") {
			out += ".*";
			i++;
		} else if (ch === "*") out += "[^/]*";
		else if (ch === "?") out += "[^/]";
		else if (/[.+^${}()|[\]\\]/.test(ch)) out += `\\${ch}`;
		else out += ch;
	}
	out += "$";
	return new RegExp(out, "i");
}

function splitGlobRoot(path: string): { root: string; pattern: string } {
	const parts = path.split("/").filter((p) => p.length > 0);
	const idx = parts.findIndex(hasGlob);
	if (idx < 0) {
		const { dir, name } = splitDirAndName(path);
		return { root: dir || "/", pattern: name };
	}
	return {
		root: parts.slice(0, idx).join("/") || "/",
		pattern: parts.slice(idx).join("/"),
	};
}

function relativePathFromRoot(rootPath: string, filePath: string): string {
	const root = rootPath === "/" ? "" : rootPath.replace(/\/+$/g, "");
	if (!root) return filePath;
	const prefix = `${root}/`;
	return filePath.startsWith(prefix) ? filePath.slice(prefix.length) : filePath;
}

function globSearchDepth(pattern: string): number {
	if (pattern.includes("**")) return MAX_EXPLICIT_GLOB_DEPTH;
	const { dir } = splitDirAndName(pattern);
	if (!dir) return 0;
	return Math.min(dir.split("/").filter(Boolean).length, MAX_EXPLICIT_GLOB_DEPTH);
}

async function statPath(app: App, path: string): Promise<{ type: string } | null> {
	try {
		return await app.vault.adapter.stat(path);
	} catch {
		return null;
	}
}

async function collectSupportedFiles(
	app: App,
	folderPath: string,
	maxDepth: number,
): Promise<string[]> {
	const files: string[] = [];
	const visit = async (dir: string, depth: number): Promise<void> => {
		const listing = await app.vault.adapter.list(dir || "/");
		files.push(...listing.files.filter(hasSupportedExtension));
		if (depth >= maxDepth) return;
		for (const folder of listing.folders.sort()) {
			await visit(folder, depth + 1);
		}
	};

	try {
		await visit(folderPath === "/" ? "/" : folderPath, 0);
	} catch {
		return [];
	}
	return files.sort();
}

async function expandGlobSource(
	app: App,
	path: string,
	options: ExpandSourceOptions = {},
): Promise<string[]> {
	const { root, pattern } = splitGlobRoot(path);
	const files = await collectSupportedFiles(app, root, globSearchDepth(pattern));
	const re = globToRegExp(pattern);
	const matches = files.filter((file) => {
		const relative = relativePathFromRoot(root, file);
		return re.test(relative);
	});
	if (matches.length > 0) return matches;
	return options.noMatchAsEmpty ? [] : [path];
}

async function expandSource(
	app: App,
	source: string,
	settings: SourceResolutionSettings = {},
	options: ExpandSourceOptions = {},
): Promise<string[]> {
	const path = normalizePath(source);

	if (hasGlob(path)) {
		return expandGlobSource(app, path, options);
	}

	const stat = await statPath(app, path);
	if (stat && stat.type === "folder") {
		const matches = await collectSupportedFiles(
			app,
			path,
			exportFolderMaxDepth(
				settings.exportFolderGranularity ?? "flat",
				settings.exportFolderCustomPathTemplate,
			),
		);
		if (matches.length > 0) return matches;
		return options.noMatchAsEmpty ? [] : [path];
	}

	if (options.missingFileAsEmpty && (!stat || stat.type !== "file")) {
		return [];
	}

	return [path];
}

async function expandSourceGroup(
	app: App,
	group: SourceGroup,
	settings: SourceResolutionSettings,
): Promise<string[]> {
	if (!group.alternatives) {
		return expandSource(app, group.paths[0], settings);
	}

	const matches: string[] = [];
	for (const path of group.paths) {
		matches.push(
			...(await expandSource(app, path, settings, {
				noMatchAsEmpty: true,
				missingFileAsEmpty: true,
			})),
		);
	}

	if (matches.length > 0) return matches;
	return expandSource(app, group.paths[0], settings);
}

async function expandSourceGroups(
	app: App,
	groups: SourceGroup[],
	settings: SourceResolutionSettings,
): Promise<ResolvedSource[]> {
	const out = new Map<string, ResolvedSource>();
	for (const group of groups) {
		const named = new Set(group.paths.map((p) => normalizePath(p)));
		for (const path of await expandSourceGroup(app, group, settings)) {
			const found = !named.has(path);
			const seen = out.get(path);
			if (!seen) out.set(path, { path, found });
			else if (!found) seen.found = false;
		}
	}
	return [...out.values()];
}

export async function loadExport(app: App, source: string): Promise<ExportShape> {
	const path = normalizePath(source);
	let raw: string;
	try {
		raw = await app.vault.adapter.read(path);
	} catch {
		throw new DataLoadError(`File not found: ${path}`, path);
	}

	const format = detectFormat(path);

	if (format === "gpx") {
		try {
			const shape = parseGPX(raw);
			return { ...shape, detectedFormat: "gpx" };
		} catch (e) {
			const msg = e instanceof GPXParseError || e instanceof Error ? e.message : String(e);
			throw new DataLoadError(`Invalid GPX: ${msg}`, path);
		}
	}

	if (format === "csv") {
		try {
			const shape = parseExportCSV(raw);
			return { ...shape, detectedFormat: "iso-me-csv" };
		} catch (e) {
			const msg = e instanceof CSVParseError || e instanceof Error ? e.message : String(e);
			throw new DataLoadError(`Invalid CSV: ${msg}`, path);
		}
	}

	if (format === "markdown") {
		try {
			const shape = parseExportMarkdown(raw);
			return { ...shape, detectedFormat: "iso-me-markdown" };
		} catch (e) {
			const msg = e instanceof MarkdownParseError || e instanceof Error ? e.message : String(e);
			throw new DataLoadError(`Invalid Markdown: ${msg}`, path);
		}
	}

	return parseJSONExport(raw, path);
}

function preprocessSourceGroups(
	sources: string[],
	settings: SourceResolutionSettings = {},
	now: Date = new Date(),
): SourceGroup[] {
	const folder = normalizeVaultFolder(settings.exportsFolder ?? "");
	const out: SourceGroup[] = [];
	for (const raw of sources) {
		const trimmed = raw.trim();
		if (!trimmed) continue;
		if (isDateKeyword(trimmed)) {
			for (const date of resolveDateKeyword(trimmed, now)) {
				out.push({ paths: dateLookupPaths(date, settings), alternatives: true });
			}
			continue;
		}
		// Naming the exports folder itself means that folder, not one inside it.
		if (folder && !trimmed.includes("/") && normalizeVaultFolder(trimmed) !== folder) {
			out.push({ paths: [joinVaultPath(folder, trimmed)], alternatives: false });
			continue;
		}
		out.push({ paths: [trimmed], alternatives: false });
	}
	return out;
}

export function preprocessSources(
	sources: string[],
	settings: SourceResolutionSettings = {},
	now: Date = new Date(),
): string[] {
	const out: string[] = [];
	for (const group of preprocessSourceGroups(sources, settings, now)) {
		out.push(...group.paths);
	}
	return out;
}

export async function resolveExportPaths(app: App, sources: string[], settings: SourceResolutionSettings = {}): Promise<string[]> {
	return (await expandSourceGroups(app, preprocessSourceGroups(sources, settings), settings)).map((s) => s.path);
}

export async function loadExports(
	app: App,
	sources: string[],
	settings: SourceResolutionSettings = {},
): Promise<ExportShape> {
	const resolved = await expandSourceGroups(app, preprocessSourceGroups(sources, settings), settings);
	const results = await Promise.allSettled(resolved.map((s) => loadExport(app, s.path)));
	const loaded: ExportShape[] = [], paths: string[] = [], skipped: SkippedSource[] = [];
	const errors: Error[] = [];
	results.forEach((result, i) => {
		const { path, found } = resolved[i];
		if (result.status === "fulfilled") {
			loaded.push(result.value);
			paths.push(path);
			return;
		}
		// A file the block names must load. One a search turned up may be any note or half-synced file.
		const error = result.reason instanceof Error ? result.reason : new Error(String(result.reason));
		if (!found) throw error;
		errors.push(error);
		skipped.push({ path, reason: error.message });
	});
	if (!loaded.length && errors.length) throw errors[0];
	const merged = mergeExports(loaded, paths);
	if (skipped.length && merged.receipt) merged.receipt.skipped = skipped;
	return merged;
}
