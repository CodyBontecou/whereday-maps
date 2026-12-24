import { validCoordinate } from "./atlas";
import { ExportShape, LocationPoint, Visit } from "./types";

type Dict = Record<string, unknown>;
const dict = (value: unknown): Dict | null => value && typeof value === "object" && !Array.isArray(value) ? value as Dict : null;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;

/**
 * Google has shipped several exports under similar names:
 * - Android phones: `Timeline.json`, an object with `semanticSegments`
 * - iPhones: `location-history.json`, an array of segments with `geo:` coordinates
 * - Takeout until 2024: monthly `2023_MARCH.json` files with `timelineObjects`
 * - Takeout until 2024: `Records.json`, a raw sensor log that is recognized but not read
 */
export type GoogleTimelineKind = "android" | "iphone" | "takeout" | "records";

export function googleTimelineKind(data: unknown): GoogleTimelineKind | null {
	if (Array.isArray(data)) {
		return data.slice(0, 50).some(item => {
			const segment = dict(item);
			return !!segment && typeof segment.startTime === "string" && ["visit", "activity", "timelinePath", "timelineMemory"].some(key => key in segment);
		}) ? "iphone" : null;
	}
	const root = dict(data);
	if (!root) return null;
	if (Array.isArray(root.semanticSegments) || Array.isArray(root.rawSignals)) return "android";
	if (Array.isArray(root.timelineObjects)) return "takeout";
	const first = dict(list(root.locations)[0]);
	return first && ("latitudeE7" in first || "timestampMs" in first) ? "records" : null;
}

/** UTC, so the same visit exported in two timezones stays one visit. */
function time(value: unknown): string | null {
	const ms = typeof value === "string" ? Date.parse(value) : NaN;
	return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
function epoch(value: unknown): string | null {
	const ms = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
	return value !== "" && Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? new Date(ms).toISOString() : null;
}

type Coordinate = [number, number];
/** `48.1371°, 11.5754°`, `geo:48.1371,11.5754`, or either wrapped in `{ latLng }`. */
function coordinate(value: unknown): Coordinate | null {
	const raw = typeof value === "string" ? value : dict(value)?.latLng;
	if (typeof raw !== "string") return null;
	const match = raw.match(/^\s*(?:geo:)?\s*(-?\d+(?:\.\d+)?)\s*°?\s*,\s*(-?\d+(?:\.\d+)?)/);
	if (!match) return null;
	const lat = Number(match[1]), lon = Number(match[2]);
	return validCoordinate(lat, lon) ? [lat, lon] : null;
}
function coordinateE7(lat: unknown, lon: unknown): Coordinate | null {
	if (typeof lat !== "number" || typeof lon !== "number") return null;
	// Some Takeout files overflowed 32 bits; those values wrap by 2^32.
	const wrap = (value: number, limit: number) => value > limit ? value - 4294967296 : value;
	const result: Coordinate = [wrap(lat, 900000000) / 1e7, wrap(lon, 1800000000) / 1e7];
	return validCoordinate(result[0], result[1]) ? result : null;
}

/** Google names only home and work in phone exports. Its other types say nothing about the place. */
function placeName(type: unknown): string | null {
	const key = typeof type === "string" ? type.toUpperCase().replace(/[^A-Z]+/g, "_").replace(/^(TYPE_)?(INFERRED_)?/, "") : "";
	return key === "HOME" ? "Home" : key === "WORK" ? "Work" : null;
}

function visit(at: Coordinate, arrivedAt: string, departedAt: string | null, locationName: string | null, address: string | null = null): Visit {
	const minutes = departedAt ? (Date.parse(departedAt) - Date.parse(arrivedAt)) / 60000 : NaN;
	const valid = minutes >= 0;
	return {
		latitude: at[0], longitude: at[1], arrivedAt, departedAt: valid ? departedAt : null,
		durationMinutes: valid ? minutes : null, locationName, address, notes: null,
	};
}

/** Collects one ordered track. Endpoints of a journey only fill in where Google saved no path. */
class Track {
	private points = new Map<number, LocationPoint>();
	private endpoints: { at: Coordinate; time: string }[][] = [];
	/** Path times are often whole minutes. Points sharing one keep their order, a second apart, so the line stays whole. */
	add(at: Coordinate, timestamp: string, extra: Partial<LocationPoint> = {}): void {
		let ms = Date.parse(timestamp);
		for (let tries = 0; tries < 59; tries++) {
			const existing = this.points.get(ms);
			if (!existing) break;
			if (existing.latitude === at[0] && existing.longitude === at[1]) return;
			ms += 1000;
		}
		this.points.set(ms, { latitude: at[0], longitude: at[1], timestamp: new Date(ms).toISOString(), isOutlier: false, ...extra });
	}
	journey(start: Coordinate | null, startedAt: string | null, end: Coordinate | null, endedAt: string | null): void {
		const ends: { at: Coordinate; time: string }[] = [];
		if (start && startedAt) ends.push({ at: start, time: startedAt });
		if (end && endedAt) ends.push({ at: end, time: endedAt });
		if (ends.length) this.endpoints.push(ends);
	}
	get empty(): boolean { return this.points.size === 0 && this.endpoints.length === 0; }
	finish(): LocationPoint[] | null {
		const times = [...this.points.keys()].sort((a, b) => a - b);
		const covered = (from: number, until: number): boolean => {
			let low = 0, high = times.length;
			while (low < high) { const middle = (low + high) >> 1; if (times[middle] < from) low = middle + 1; else high = middle; }
			return low < times.length && times[low] <= until;
		};
		const missing = this.endpoints.filter(ends => !covered(Date.parse(ends[0].time), Date.parse(ends[ends.length - 1].time)));
		for (const end of missing.flat()) this.add(end.at, end.time);
		return this.points.size ? [...this.points.entries()].sort((a, b) => a[0] - b[0]).map(entry => entry[1]) : null;
	}
}

function parsePhone(segments: unknown[], frequentPlaces: unknown[], rawSignals: unknown[]): ExportShape {
	const visits: Visit[] = [], track = new Track(), labels = new Map<string, string>();
	for (const item of frequentPlaces) {
		const place = dict(item), id = text(place?.placeId ?? place?.placeID), label = placeName(place?.label);
		if (id && label) labels.set(id, label);
	}
	for (const item of segments) {
		const segment = dict(item);
		if (!segment) continue;
		const start = time(segment.startTime), end = time(segment.endTime);
		const stay = dict(segment.visit), activity = dict(segment.activity);
		if (stay && start) {
			const place = dict(stay.topCandidate), at = coordinate(place?.placeLocation);
			// Higher levels are places inside the stay that contains them, such as a shop in a mall.
			if (at && !(Number(stay.hierarchyLevel) > 0)) {
				visits.push(visit(at, start, end, placeName(place?.semanticType) ?? labels.get(text(place?.placeId ?? place?.placeID) ?? "") ?? null));
			}
		}
		if (activity) track.journey(coordinate(activity.start), start, coordinate(activity.end), end);
		for (const entry of list(segment.timelinePath)) {
			const step = dict(entry), at = coordinate(step?.point);
			if (!step || !at) continue;
			const offset = step.durationMinutesOffsetFromStartTime, minutes = offset == null || offset === "" ? NaN : Number(offset);
			const when = time(step.time) ?? (start && Number.isFinite(minutes) ? epoch(Date.parse(start) + minutes * 60000) : null);
			if (when) track.add(at, when);
		}
	}
	// The raw log covers only recent weeks and repeats the path with more noise.
	if (track.empty) for (const item of rawSignals) {
		const position = dict(dict(item)?.position), at = coordinate(position?.LatLng ?? position?.latLng), when = time(position?.timestamp);
		if (!position || !at || !when) continue;
		const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
		track.add(at, when, { altitude: number(position.altitudeMeters), speed: number(position.speedMetersPerSecond), horizontalAccuracy: number(position.accuracyMeters) });
	}
	return { visits: visits.length ? visits : null, points: track.finish() };
}

function parseTakeout(objects: unknown[]): ExportShape {
	const visits: Visit[] = [], track = new Track();
	for (const item of objects) {
		const stay = dict(dict(item)?.placeVisit), move = dict(dict(item)?.activitySegment), duration = dict((stay ?? move)?.duration);
		const start = time(duration?.startTimestamp) ?? epoch(duration?.startTimestampMs), end = time(duration?.endTimestamp) ?? epoch(duration?.endTimestampMs);
		if (stay && start) {
			// Google sometimes leaves the chosen place without coordinates; its next guess is close by.
			const places = [stay.location, ...list(stay.otherCandidateLocations)].map(dict);
			const at = places.map(p => coordinateE7(p?.latitudeE7, p?.longitudeE7)).find(p => p !== null) ?? coordinateE7(stay.centerLatE7, stay.centerLngE7);
			const place = places[0];
			if (at) visits.push(visit(at, start, end, text(place?.name) ?? placeName(place?.semanticType), text(place?.address)?.replace(/\s*\n\s*/g, ", ") ?? null));
		}
		if (move) {
			const from = dict(move.startLocation), to = dict(move.endLocation);
			const begin = coordinateE7(from?.latitudeE7, from?.longitudeE7), finish = coordinateE7(to?.latitudeE7, to?.longitudeE7);
			if (begin && start) track.add(begin, start);
			if (finish && end) track.add(finish, end);
			// `waypointPath` has no times and is often Google's guess at the road taken, so only recorded points are read.
			for (const entry of list(dict(move.simplifiedRawPath)?.points)) {
				const point = dict(entry), at = coordinateE7(point?.latE7, point?.lngE7), when = time(point?.timestamp) ?? epoch(point?.timestampMs);
				if (at && when) track.add(at, when);
			}
		}
	}
	return { visits: visits.length ? visits : null, points: track.finish() };
}

export function parseGoogleTimeline(data: unknown): ExportShape {
	const kind = googleTimelineKind(data), root = dict(data);
	if (kind === "records") throw new Error("Records.json is Google's raw sensor log. Use the monthly files in Takeout's Semantic Location History folder, or export Timeline from the Google Maps app.");
	const shape = kind === "takeout" ? parseTakeout(list(root?.timelineObjects))
		: kind === "iphone" ? parsePhone(data as unknown[], [], [])
			: parsePhone(list(root?.semanticSegments), list(dict(root?.userLocationProfile)?.frequentPlaces), list(root?.rawSignals));
	return { ...shape, detectedFormat: "google-timeline" };
}
