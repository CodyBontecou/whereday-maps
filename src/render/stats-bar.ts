import { trackSegments } from "../journal";
import { plural } from "../places";
import { DetectedFormat, ExportShape, LocationPoint } from "../types";

export interface MapStats {
	visitCount: number;
	outingCount: number;
	pointCount: number;
	dateRange: { earliest: Date; latest: Date } | null;
	totalDistanceKm: number;
	averageSpeedKmh: number;
	topPlace: { name: string; count: number } | null;
	detectedFormat: DetectedFormat | undefined;
}

const FORMAT_LABELS: Record<DetectedFormat, string> = {
	"iso-me-json": "JSON",
	"iso-me-csv": "CSV",
	"iso-me-markdown": "MD",
	owntracks: "OwnTracks",
	overland: "Overland",
	"google-timeline": "Google Timeline",
	gpx: "GPX",
	geojson: "GeoJSON",
	"whereday-outings": "Outings",
	"unknown-json": "JSON",
};

export function formatLabel(f: DetectedFormat | undefined): string {
	if (!f) return "";
	return FORMAT_LABELS[f] ?? f;
}

function distanceBetween(a: LocationPoint, b: LocationPoint): number {
	const R = 6371e3; // Earth's radius in meters
	const φ1 = (a.latitude * Math.PI) / 180;
	const φ2 = (b.latitude * Math.PI) / 180;
	const Δφ = ((b.latitude - a.latitude) * Math.PI) / 180;
	const Δλ = ((b.longitude - a.longitude) * Math.PI) / 180;
	const sinΔφ2 = Math.sin(Δφ / 2);
	const sinΔλ2 = Math.sin(Δλ / 2);
	const aH =
		sinΔφ2 * sinΔφ2 + Math.cos(φ1) * Math.cos(φ2) * sinΔλ2 * sinΔλ2;
	return R * 2 * Math.atan2(Math.sqrt(aH), Math.sqrt(1 - aH));
}

export function computeStats(data: ExportShape): MapStats {
	const visits = data.visits ?? [];
	const points = data.points ?? [];

	// Date range
	let earliest: Date | null = null;
	let latest: Date | null = null;
	for (const v of visits) {
		const d = new Date(v.arrivedAt);
		if (!isNaN(d.getTime())) {
			if (!earliest || d < earliest) earliest = d;
			if (!latest || d > latest) latest = d;
		}
	}
	for (const p of points) {
		const d = new Date(p.timestamp);
		if (!isNaN(d.getTime())) {
			if (!earliest || d < earliest) earliest = d;
			if (!latest || d > latest) latest = d;
		}
	}

	for (const outing of data.outings ?? []) {
		for (const timestamp of [outing.startedAt, outing.effectiveEndAt]) {
			const d = new Date(timestamp);
			if (!isNaN(d.getTime())) {
				if (!earliest || d < earliest) earliest = d;
				if (!latest || d > latest) latest = d;
			}
		}
	}

	// Total distance (from clean points only)
	let totalDistanceKm = 0;
	const segments = trackSegments(points);
	const cleanPoints = segments.flat();
	for (const segment of segments) for (let i = 1; i < segment.length; i++) {
		totalDistanceKm += distanceBetween(segment[i - 1], segment[i]) / 1000;
	}

	// Average speed (from clean points with speed data)
	let totalSpeed = 0;
	let speedCount = 0;
	for (const p of cleanPoints) {
		if (p.speed != null && p.speed >= 0) {
			totalSpeed += p.speed;
			speedCount++;
		}
	}
	const averageSpeedKmh = speedCount > 0 ? (totalSpeed / speedCount) * 3.6 : 0;

	// Top visited place
	const nameFreq = new Map<string, number>();
	for (const v of visits) {
		const name = v.locationName?.trim();
		if (name) nameFreq.set(name, (nameFreq.get(name) ?? 0) + 1);
	}
	let topPlace: { name: string; count: number } | null = null;
	for (const [name, count] of nameFreq) {
		if (!topPlace || count > topPlace.count) topPlace = { name, count };
	}

	return {
		visitCount: visits.length,
		outingCount: data.outings?.length ?? 0,
		pointCount: points.length,
		dateRange: earliest && latest ? { earliest, latest } : null,
		totalDistanceKm,
		averageSpeedKmh,
		topPlace,
		detectedFormat: data.detectedFormat,
	};
}

/** The extra facts `show_stats` adds under a map, as one quiet line of text. */
export function statsLine(stats: MapStats): string {
	return [
		stats.outingCount ? plural(stats.outingCount, "outing") : "",
		stats.visitCount ? plural(stats.visitCount, "visit") : "",
		stats.pointCount ? plural(stats.pointCount, "GPS point") : "",
		stats.averageSpeedKmh > 0 ? `average speed ${Math.round(stats.averageSpeedKmh)} km/h` : "",
		stats.topPlace && stats.topPlace.count >= 2 ? `most visits: ${stats.topPlace.name} (${stats.topPlace.count.toLocaleString()})` : "",
		stats.detectedFormat ? `from ${formatLabel(stats.detectedFormat)}` : "",
	].filter(Boolean).join(", ");
}
