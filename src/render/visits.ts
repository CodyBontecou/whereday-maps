import * as L from "leaflet";
import { localDay, sortedVisits } from "../atlas";
import { placeLabel, PlaceTime, spanLabel } from "../places";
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
	const dur = visit.durationMinutes == null ? "—" : spanLabel(visit.durationMinutes);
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

/** One popup per place: the visit itself, or a short list with the notes people wrote. */
export function buildPlacePopup({ place, visits, minutes }: PlaceTime): string {
	if (visits.length === 1) return buildVisitPopup(visits[0]);
	const newest = sortedVisits(visits).reverse(), oldest = newest[newest.length - 1];
	const parts = [
		place.name ? `<div class="iso-me-popup-title">${escapeHtml(place.name)}</div>` : "",
		place.address ? `<div class="iso-me-popup-address">${escapeHtml(place.address)}</div>` : "",
		`<div class="iso-me-popup-times">${visits.length.toLocaleString()} visits · ${escapeHtml(localDay(new Date(oldest.arrivedAt)))} → ${escapeHtml(localDay(new Date(newest[0].arrivedAt)))}</div>`,
		minutes > 0 ? `<div class="iso-me-popup-duration">Total: ${escapeHtml(spanLabel(minutes))}</div>` : "",
	];
	if (visits.length <= POPUP_VISITS) for (const v of newest) {
		parts.push(`<div class="iso-me-popup-visit">${escapeHtml(fmtDateTime(v.arrivedAt))}${v.durationMinutes == null ? "" : ` · ${escapeHtml(spanLabel(v.durationMinutes))}`}</div>`);
		if (v.notes) parts.push(`<div class="iso-me-popup-notes">${escapeHtml(v.notes)}</div>`);
	}
	return parts.join("");
}
const POPUP_VISITS = 8;
/** Numbers past this would cover the map; those places are plain dots. */
export const NUMBERED_PLACES = 20;

export interface PlaceLook { color: string; off: string; halo: string; numbered: boolean; by: "minutes" | "visits"; /** Draw places without visits in the chosen period, in grey. */ rest: boolean }

export interface PlaceMarker { layer: L.Layer; at: L.LatLngTuple; radius: number; here: boolean }

/** Zoomed out, a city's small places would bury its main one. Leave out markers whose middle is under a bigger one. */
export function hiddenMarkers(markers: PlaceMarker[], position: (at: L.LatLngTuple) => { x: number; y: number }): Set<PlaceMarker> {
	const kept: { x: number; y: number; radius: number }[] = [], hidden = new Set<PlaceMarker>();
	for (const marker of markers.slice().sort((a, b) => Number(b.here) - Number(a.here) || b.radius - a.radius)) {
		const { x, y } = position(marker.at);
		if (kept.some(k => (k.x - x) ** 2 + (k.y - y) ** 2 < k.radius ** 2)) hidden.add(marker);
		else kept.push({ x, y, radius: marker.radius });
	}
	return hidden;
}

export function renderPlaceMarkers(target: L.LayerGroup, times: PlaceTime[], look: PlaceLook): { bounds: L.LatLngTuple[]; markers: PlaceMarker[] } {
	const bounds: L.LatLngTuple[] = [], markers: PlaceMarker[] = [], timed = look.by === "minutes" && times.some(t => t.minutes > 0);
	const size = (t: PlaceTime) => timed ? t.minutes : t.visits.length;
	const most = times.reduce((max, t) => Math.max(max, size(t)), 0) || 1;
	// Quiet places first, then big before small, so nothing hides under a bigger circle.
	const order = times.filter(t => look.rest || t.visits.length).sort((a, b) => Number(a.visits.length > 0) - Number(b.visits.length > 0) || size(b) - size(a));
	for (const time of order) {
		const { place } = time, here = time.visits.length > 0, at: L.LatLngTuple = [place.latitude, place.longitude];
		const popup = buildPlacePopup(here ? time : { place, visits: place.visits, minutes: place.minutes });
		if (look.numbered && place.rank <= NUMBERED_PLACES) {
			const side = place.rank === 1 ? 34 : 26, label = `${place.rank}. ${placeLabel(place)}`;
			const layer = L.marker(at, {
				icon: L.divIcon({ className: `wd-pin${here ? place.rank === 1 ? " is-main" : "" : " is-off"}`, html: String(place.rank), iconSize: [side, side] }),
				title: label, alt: label, zIndexOffset: (here ? 100000 : 0) - place.rank * 1000,
			}).bindPopup(popup).addTo(target);
			markers.push({ layer, at, radius: side / 2, here });
		} else {
			const radius = here && !look.numbered ? 5 + 13 * Math.sqrt(size(time) / most) : 5;
			const layer = L.circleMarker(at, { radius, color: look.halo, weight: 2.5, fillColor: here ? look.color : look.off, fillOpacity: 1 })
				.bindPopup(popup).addTo(target);
			markers.push({ layer, at, radius, here });
		}
		if (here) bounds.push(at);
	}
	return { bounds, markers };
}

/** The journal's markers: one per visit, in the ink its dial uses. */
export function renderVisitMarkers(
	target: L.LayerGroup,
	visits: Visit[],
	color: (visit: Visit) => string,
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
		const ink = color(v);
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
