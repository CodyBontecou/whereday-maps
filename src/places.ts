import { distanceMeters, localDay, parseDay, validCoordinate } from "./atlas";
import { dayWindow, visitEnd } from "./journal";
import { ExportShape, Visit } from "./types";

/** Visits to the same spot. `rank` 1 is the main place. */
export interface Place { latitude: number; longitude: number; name: string | null; address: string | null; visits: Visit[]; minutes: number; rank: number }

const NEAR_METERS = 60, CELL = 0.001;

/** Minutes of a visit inside a window. Open visits run to the export snapshot. */
export function visitMinutes(v: Visit, snapshot?: string, window?: Pick<Period, "start" | "end">): number {
	const start = Date.parse(v.arrivedAt);
	const end = !v.departedAt && v.durationMinutes != null && Number.isFinite(v.durationMinutes) ? start + Math.max(0, v.durationMinutes) * 60000 : visitEnd(v, snapshot);
	return Math.max(0, Math.min(end, window?.end ?? Infinity) - Math.max(start, window?.start ?? -Infinity)) / 60000 || 0;
}

/** Recorded positions drift, so visits within 60 m share a place unless their names differ. `span` limits the time counted. */
export function groupPlaces(visits: Visit[], snapshot?: string, span?: Pick<Period, "start" | "end">): Place[] {
	const cells = new Map<string, Place[]>(), places: Place[] = [];
	const same = (name: string | null) => name?.toLocaleLowerCase() ?? null;
	for (const v of visits) {
		if (!Number.isFinite(Date.parse(v.arrivedAt)) || !validCoordinate(v.latitude, v.longitude)) continue;
		const name = v.locationName?.trim() || null;
		// Degrees of longitude shrink towards the poles; keep cells at least 60 m wide.
		const x = Math.floor(v.longitude * Math.max(0.05, Math.cos(Math.round(v.latitude) * Math.PI / 180)) / CELL), y = Math.floor(v.latitude / CELL);
		let best: Place | null = null, score = Infinity;
		for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const place of cells.get(`${x + dx}:${y + dy}`) ?? []) {
			const matches = same(place.name) === same(name);
			if (!matches && place.name && name) continue;
			const meters = distanceMeters([v.latitude, v.longitude], [place.latitude, place.longitude]);
			const value = meters + (matches ? 0 : NEAR_METERS);
			if (meters <= NEAR_METERS && value < score) { best = place; score = value; }
		}
		if (!best) {
			best = { latitude: v.latitude, longitude: v.longitude, name, address: null, visits: [], minutes: 0, rank: 0 };
			places.push(best);
			const key = `${x}:${y}`, cell = cells.get(key);
			if (cell) cell.push(best); else cells.set(key, [best]);
		}
		best.visits.push(v); best.minutes += visitMinutes(v, snapshot, span);
		best.name ??= name; best.address ??= v.address?.trim() || null;
	}
	places.sort((a, b) => b.minutes - a.minutes || b.visits.length - a.visits.length);
	places.forEach((place, i) => { place.rank = i + 1; });
	return places;
}
export function placeLabel(place: Pick<Place, "name">): string { return place.name ?? "Unnamed place"; }

export type PeriodUnit = "day" | "month" | "year";
export interface Period { key: string; start: number; end: number }
export interface Periods { unit: PeriodUnit; items: Period[] }

const DAY = 86400000, DAYS_AS_DAYS = 45, DAYS_AS_MONTHS = 550;

export function dayPeriod(day: string): Period {
	const [start, end] = dayWindow(day);
	return { key: day, start, end };
}

/** The time a block's `from` and `until` cover, both days included. */
export function daySpan(from?: string, until?: string): Pick<Period, "start" | "end"> | undefined {
	if (!from && !until) return undefined;
	return { start: from ? dayWindow(from)[0] : -Infinity, end: until ? dayWindow(until)[1] : Infinity };
}

/** What the picker under a map offers: days, or months and years when there are too many days. Only periods with data. */
export function mapPeriods(data: ExportShape, from?: string, until?: string): Periods {
	const days = new Set<string>();
	const add = (time: number) => { if (Number.isFinite(time)) days.add(localDay(new Date(time))); };
	for (const v of data.visits ?? []) {
		const start = Date.parse(v.arrivedAt), end = visitEnd(v, data.exportDate);
		add(start);
		// A stay fills every day it covers, but a forgotten open visit shouldn't invent months.
		if (end - start < DAYS_AS_DAYS * DAY) for (let t = start + DAY; t < end; t += DAY) add(t);
		if (end - start < DAYS_AS_DAYS * DAY && end > start) add(end - 1);
	}
	for (const p of data.points ?? []) if (!p.isOutlier) add(Date.parse(p.timestamp));
	for (const o of data.outings ?? []) add(Date.parse(o.startedAt));
	const sorted = [...days].filter(day => (!from || day >= from) && (!until || day <= until)).sort();
	if (!sorted.length) return { unit: "day", items: [] };
	const span = (parseDay(sorted[sorted.length - 1])!.getTime() - parseDay(sorted[0])!.getTime()) / DAY + 1;
	if (span <= DAYS_AS_DAYS) return { unit: "day", items: sorted.map(dayPeriod) };
	const unit = span <= DAYS_AS_MONTHS ? "month" : "year", length = unit === "month" ? 7 : 4;
	return { unit, items: [...new Set(sorted.map(day => day.slice(0, length)))].map(key => {
		const [year, month] = key.split("-").map(Number);
		const at = (y: number, m: number) => { const date = new Date(y, m, 1); date.setFullYear(y, m, 1); return date.getTime(); };
		return { key, start: unit === "month" ? at(year, month - 1) : at(year, 0), end: unit === "month" ? at(year, month) : at(year + 1, 0) };
	}) };
}

/** Visits that touch the window, including ones that began before it. */
export function visitsIn(visits: Visit[], window: Period, snapshot?: string): Visit[] {
	return visits.filter(v => { const start = Date.parse(v.arrivedAt); return start < window.end && (start >= window.start || visitEnd(v, snapshot) > window.start); });
}

export interface PlaceTime { place: Place; visits: Visit[]; minutes: number }
export function placeTimes(places: Place[], window?: Period | null, snapshot?: string): PlaceTime[] {
	if (!window) return places.map(place => ({ place, visits: place.visits, minutes: place.minutes }));
	return places.map(place => { const visits = visitsIn(place.visits, window, snapshot); return { place, visits, minutes: visits.reduce((sum, v) => sum + visitMinutes(v, snapshot, window), 0) }; });
}

/** "2 h 38 min"; whole hours once a total passes a day. */
export function spanLabel(minutes: number): string {
	const rounded = Math.round(minutes);
	if (rounded < 1) return "under 1 min";
	if (rounded < 60) return `${rounded} min`;
	if (rounded > 1440) return `${Math.round(rounded / 60).toLocaleString()} h`;
	return `${Math.floor(rounded / 60)} h${rounded % 60 ? ` ${rounded % 60} min` : ""}`;
}
export function kmLabel(km: number): string {
	return km < 1 ? `${Math.round(km * 1000)} m` : km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString()} km`;
}
export const plural = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString()} ${count === 1 ? one : many}`;
export function timeLabel(time: number): string {
	return new Date(time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
/** Long date; the year only when it isn't this one. */
export function dayTitle(day: string, now = new Date()): string {
	const date = parseDay(day);
	if (!date) return day;
	return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
export function periodTitle(period: Period, unit: PeriodUnit): string {
	if (unit === "day") return dayTitle(period.key);
	return unit === "year" ? period.key : new Date(period.start).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}
/** One label for everything on the map, written the way the reader's language writes ranges. */
export function rangeTitle({ unit, items }: Periods): string {
	if (!items.length) return "";
	if (items.length === 1) return periodTitle(items[0], unit);
	const format = new Intl.DateTimeFormat(undefined, unit === "day" ? { year: "numeric", month: "long", day: "numeric" } : { year: "numeric", month: "long" });
	return unit === "year" ? `${items[0].key} – ${items[items.length - 1].key}` : format.formatRange(new Date(items[0].start), new Date(items[items.length - 1].start));
}
