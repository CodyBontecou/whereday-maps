import { trackSegments } from "../journal";
import * as L from "leaflet";
import { kmLabel } from "../places";
import { LocationPoint } from "../types";
import { escapeHtml } from "./visits";

const MAX_POINTS = 60000;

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

export interface RouteLook { color: string; halo: string; weight: number; opacity: number; dash?: string; /** Mark where a lone track starts and ends. */ ends?: boolean }

/** All tracks as one line layer. Each track is thinned evenly but keeps its ends. */
export function renderRoutes(target: L.LayerGroup, points: LocationPoint[], look: RouteLook): L.LatLngTuple[] {
	const segments = trackSegments(points), total = segments.reduce((sum, segment) => sum + segment.length, 0);
	const share = Math.min(1, MAX_POINTS / total);
	const lines: L.LatLngTuple[][] = [], bounds: L.LatLngTuple[] = [];
	let meters = 0;
	const dot = (at: L.LatLngTuple, fill: string, radius = 5) => L.circleMarker(at, { radius, color: look.color, weight: 2, fillColor: fill, fillOpacity: 1, opacity: look.opacity }).addTo(target);
	for (const segment of segments) {
		const line = downsample(segment, Math.max(2, Math.ceil(segment.length * share))).map(p => [p.latitude, p.longitude] as L.LatLngTuple);
		for (const coordinate of line) bounds.push(coordinate);
		if (line.length === 1) { dot(line[0], look.color, 2); continue; }
		meters += totalDistanceMeters(segment);
		lines.push(line);
	}
	if (!lines.length) return bounds;
	L.polyline(lines, { color: look.color, weight: look.weight, opacity: look.opacity, dashArray: look.dash, lineCap: "round", lineJoin: "round" })
		.bindPopup(`<div class="iso-me-route-popup">${escapeHtml(kmLabel(meters / 1000))}${lines.length > 1 ? ` in ${lines.length.toLocaleString()} tracks` : ""}</div>`)
		.addTo(target);
	if (look.ends) {
		const last = lines[lines.length - 1];
		dot(lines[0][0], look.halo);
		dot(last[last.length - 1], look.color);
	}
	return bounds;
}
