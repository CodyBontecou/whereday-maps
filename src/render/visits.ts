import { durationLabel } from "../journal";
import * as L from "leaflet";
import { localDay } from "../atlas";
import { Visit } from "../types";

export function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function fmtDateTime(iso: string | null | undefined): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleString();
}

/** Map visit duration to circle radius: min 6px, max 22px. */
function durationRadius(minutes: number | null | undefined): number {
	if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return 8;
	// Log scale so short stops are distinguishable but long stays don't dominate
	const r = 5 + Math.log2(minutes + 1) * 3;
	return Math.min(Math.max(r, 6), 22);
}

/** Assign a fill opacity based on duration — longer stays = more opaque. */
function durationOpacity(minutes: number | null | undefined): number {
	if (minutes == null || !Number.isFinite(minutes)) return 0.6;
	if (minutes <= 5) return 0.5;
	if (minutes <= 30) return 0.65;
	if (minutes <= 120) return 0.75;
	return 0.9;
}

export function buildVisitPopup(visit: Visit): string {
	const parts: string[] = [];
	if (visit.locationName) {
		parts.push(`<div class="iso-me-popup-title">${escapeHtml(visit.locationName)}</div>`);
	}
	if (visit.address) {
		parts.push(`<div class="iso-me-popup-address">${escapeHtml(visit.address)}</div>`);
	}
	parts.push(
		`<div class="iso-me-popup-times">${escapeHtml(fmtDateTime(visit.arrivedAt))} → ${escapeHtml(fmtDateTime(visit.departedAt))}</div>`,
	);
	const dur = visit.durationMinutes == null ? "—" : durationLabel(visit.durationMinutes);
	if (dur !== "—") {
		parts.push(
			`<div class="iso-me-popup-duration">Duration: ${escapeHtml(dur)}</div>`,
		);
	}
	const sourceLabels = new Map([["automatic", "Automatic"], ["manual", "Manual"], ["imported", "Imported"]]);
	const statusLabels = new Map([["unconfirmed", "Unconfirmed"], ["confirmed", "Confirmed"], ["corrected", "Corrected"]]);
	const provenance: string[] = [];
	if (visit.source) provenance.push(`Source: ${sourceLabels.get(visit.source) ?? visit.source}`);
	if (visit.confirmationStatus) provenance.push(`Status: ${statusLabels.get(visit.confirmationStatus) ?? visit.confirmationStatus}`);
	if (provenance.length) {
		parts.push(`<div class="iso-me-popup-provenance">${escapeHtml(provenance.join(" · "))}</div>`);
	}
	if (visit.notes) {
		parts.push(`<div class="iso-me-popup-notes">${escapeHtml(visit.notes)}</div>`);
	}
	return parts.join("");
}

/** Past this many visits, repeat stays are drawn as one marker per place. */
const MANY_VISITS = 1500;

function renderPlaces(target: L.LayerGroup, visits: Visit[], color: string | ((visit: Visit) => string)): L.LatLngTuple[] {
	const places = new Map<string, Visit[]>();
	for (const v of visits) {
		// About 50 m, so a place keeps one marker when its recorded position drifts a little.
		const key = `${Math.round(v.latitude * 2000)}:${Math.round(v.longitude * 2000)}`, group = places.get(key);
		if (group) group.push(v); else places.set(key, [v]);
	}
	const bounds: L.LatLngTuple[] = [];
	const most = [...places.values()].reduce((max, group) => Math.max(max, group.length), 1);
	for (const group of [...places.values()].sort((a, b) => b.length - a.length)) {
		const newest = group.reduce((a, b) => Date.parse(b.arrivedAt) > Date.parse(a.arrivedAt) ? b : a);
		const oldest = group.reduce((a, b) => Date.parse(b.arrivedAt) < Date.parse(a.arrivedAt) ? b : a);
		const named = newest.locationName ? newest : group.find(v => v.locationName) ?? newest;
		const latlng: L.LatLngTuple = [newest.latitude, newest.longitude], ink = typeof color === "function" ? color(newest) : color;
		const minutes = group.reduce((sum, v) => sum + Math.max(0, v.durationMinutes ?? 0), 0);
		const popup = group.length === 1 ? buildVisitPopup(newest) : [
			named.locationName ? `<div class="iso-me-popup-title">${escapeHtml(named.locationName)}</div>` : "",
			named.address ? `<div class="iso-me-popup-address">${escapeHtml(named.address)}</div>` : "",
			`<div class="iso-me-popup-times">${group.length.toLocaleString()} visits · ${escapeHtml(localDay(new Date(oldest.arrivedAt)))} → ${escapeHtml(localDay(new Date(newest.arrivedAt)))}</div>`,
			minutes > 0 ? `<div class="iso-me-popup-duration">Total: ${escapeHtml(durationLabel(minutes))}</div>` : "",
		].join("");
		L.circleMarker(latlng, { radius: 5 + 14 * (group.length / most) ** 0.6, color: ink, fillColor: ink, fillOpacity: 0.75, weight: 1 })
			.bindPopup(popup).addTo(target);
		bounds.push(latlng);
	}
	return bounds;
}

export function renderVisitMarkers(
	target: L.LayerGroup,
	visits: Visit[],
	color: string | ((visit: Visit) => string),
): L.LatLngTuple[] {
	if (visits.length > MANY_VISITS) return renderPlaces(target, visits, color);
	const bounds: L.LatLngTuple[] = [];

	// Compute duration range for dynamic sizing
	const durations = visits
		.map((v) => v.durationMinutes)
		.filter((d): d is number => d != null && Number.isFinite(d) && d > 0);
	const minDur = durations.length > 0 ? Math.min(...durations) : 0;
	const maxDur = durations.length > 0 ? Math.max(...durations) : 0;
	const durRange = maxDur - minDur;

	for (const v of visits) {
		const ink = typeof color === "function" ? color(v) : color;
		const latlng: L.LatLngTuple = [v.latitude, v.longitude];
		const radius = durationRadius(v.durationMinutes);
		const opacity = durationOpacity(v.durationMinutes);

		// Thicker border for long stays when there's meaningful range
		const weight = durRange > 30 && v.durationMinutes != null && v.durationMinutes > 60 ? 3 : 2;

		L.circleMarker(latlng, {
			radius,
			color: ink,
			fillColor: ink,
			fillOpacity: opacity,
			weight,
		})
			.bindPopup(buildVisitPopup(v))
			.addTo(target);
		bounds.push(latlng);
	}

	return bounds;
}
