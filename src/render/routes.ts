import { trackSegments } from "../journal";
import * as L from "leaflet";
import { LocationPoint } from "../types";

const MAX_POINTS = 1500;
/** Past this many tracks, start and end dots would hide the map. */
const MANY_TRACKS = 150;
const MANY_TRACKS_POINTS = 60000;

function downsample<T>(arr: T[], max: number): T[] {
	if (arr.length <= max) return arr;
	const stride = arr.length / max;
	const out: T[] = [];
	for (let i = 0; i < max - 1; i++) {
		out.push(arr[Math.floor(i * stride)]);
	}
	out.push(arr[arr.length - 1]);
	return out;
}

function totalDistanceMeters(points: LocationPoint[]): number {
	let total = 0;
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1];
		const b = points[i];
		total += L.latLng(a.latitude, a.longitude).distanceTo(
			L.latLng(b.latitude, b.longitude),
		);
	}
	return total;
}

function straightDistanceMeters(points: LocationPoint[]): number {
	const a = points[0];
	const b = points[points.length - 1];
	return L.latLng(a.latitude, a.longitude).distanceTo(
		L.latLng(b.latitude, b.longitude),
	);
}

function formatDistance(meters: number): string {
	if (meters < 1000) return `${Math.round(meters)} m`;
	const km = meters / 1000;
	return km < 10 ? `${km.toFixed(2)} km` : `${km.toFixed(1)} km`;
}

export function renderRoutePolyline(target: L.LayerGroup, points: LocationPoint[], color: string): L.LatLngTuple[] {
	const bounds: L.LatLngTuple[] = [];
	const segments = trackSegments(points);
	if (segments.length > MANY_TRACKS) return renderManyTracks(target, segments, color);
	for (const segment of segments) bounds.push(...renderSegment(target,segment,color));
	return bounds;
}

/** Years of days as one thin layer. Each track is thinned evenly but keeps its ends. */
function renderManyTracks(target: L.LayerGroup, segments: LocationPoint[][], color: string): L.LatLngTuple[] {
	const total = segments.reduce((sum, segment) => sum + segment.length, 0);
	const share = Math.min(1, MANY_TRACKS_POINTS / total);
	const lines: L.LatLngTuple[][] = [], bounds: L.LatLngTuple[] = [];
	let meters = 0;
	for (const segment of segments) {
		const line = downsample(segment, Math.max(2, Math.ceil(segment.length * share))).map(p => [p.latitude, p.longitude] as L.LatLngTuple);
		for (const coordinate of line) bounds.push(coordinate);
		if (line.length === 1) {
			L.circleMarker(line[0], { radius: 2, color, fillColor: color, fillOpacity: 0.6, weight: 0 }).addTo(target);
			continue;
		}
		meters += totalDistanceMeters(segment);
		lines.push(line);
	}
	if (lines.length) {
		L.polyline(lines, { color, weight: 1.5, opacity: 0.5, lineCap: "round", lineJoin: "round" })
			.bindPopup(`<div class="iso-me-route-popup"><div><strong>${lines.length.toLocaleString()} tracks:</strong> ${formatDistance(meters)}</div></div>`)
			.addTo(target);
	}
	return bounds;
}

function renderSegment(
	target: L.LayerGroup,
	points: LocationPoint[],
	color: string,
): L.LatLngTuple[] {
	if (points.length === 0) return [];

	if (points.length === 1) {
		const p = points[0];
		const latlng: L.LatLngTuple = [p.latitude, p.longitude];
		L.circleMarker(latlng, {
			radius: 6,
			color,
			fillColor: color,
			fillOpacity: 1,
			weight: 2,
		}).addTo(target);
		return [latlng];
	}

	const sampled = downsample(points, MAX_POINTS);
	const coords = sampled.map(
		(p) => [p.latitude, p.longitude] as L.LatLngTuple,
	);

	const pathMeters = totalDistanceMeters(points);
	const straightMeters = straightDistanceMeters(points);

	const polyline = L.polyline(coords, {
		color,
		weight: 4,
		opacity: 0.9,
		lineCap: "round",
		lineJoin: "round",
	}).addTo(target);

	const popupHtml =
		`<div class="iso-me-route-popup">` +
		`<div><strong>Path:</strong> ${formatDistance(pathMeters)}</div>` +
		`<div><strong>Straight:</strong> ${formatDistance(straightMeters)}</div>` +
		`</div>`;
	polyline.bindPopup(popupHtml);

	const start = coords[0];
	const end = coords[coords.length - 1];
	L.circleMarker(start, {
		radius: 6,
		color: "#22c55e",
		fillColor: "#22c55e",
		fillOpacity: 1,
		weight: 2,
	}).addTo(target);
	L.circleMarker(end, {
		radius: 6,
		color: "#ef4444",
		fillColor: "#ef4444",
		fillOpacity: 1,
		weight: 2,
	}).addTo(target);

	return coords;
}
