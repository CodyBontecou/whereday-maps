import { ExportShape } from "../types";
import { Period, Periods, Place, periodTitle, placeTimes, plural } from "../places";
import { staySegments } from "../visualizations";
import { parseDay } from "../atlas";

/** One button per day, month or year, plus All. Returns a function that marks the current choice. */
export function renderPicker(parent: HTMLElement, periods: Periods, data: ExportShape, places: Place[], pick: (period: Period | null) => void): (key: string | null) => void {
	const { unit, items } = periods;
	const row = parent.createDiv({ cls: `wd-picker wd-picker-${unit}` });
	row.setAttribute("role", "group");
	row.setAttribute("aria-label", `Choose a ${unit}`);
	const buttons = new Map<string | null, HTMLButtonElement>();
	const add = (period: Period | null, top: string, sub: string, label: string) => {
		const button = row.createEl("button", { cls: "wd-pick" });
		button.type = "button";
		button.setAttribute("aria-label", label);
		const text = button.createSpan({ cls: "wd-pick-text" });
		text.createEl("strong", { text: top });
		if (sub) text.createSpan({ text: sub });
		button.addEventListener("click", () => pick(period));
		buttons.set(period?.key ?? null, button);
		return button;
	};
	add(null, "All", unit === "day" ? String(items.length) : "", `All ${plural(items.length, unit)}`);
	const mainVisits = new Set(places[0]?.visits);
	for (const period of items) {
		const date = parseDay(unit === "day" ? period.key : unit === "month" ? `${period.key}-01` : `${period.key}-01-01`)!;
		const title = periodTitle(period, unit);
		if (unit !== "day") {
			add(period, unit === "year" ? period.key : date.toLocaleDateString(undefined, { month: "short" }), unit === "year" ? "" : period.key.slice(0, 4), title);
			continue;
		}
		const visited = placeTimes(places, period, data.exportDate).filter(p => p.visits.length).length;
		const button = add(period, date.toLocaleDateString(undefined, { weekday: "short" }), String(date.getDate()), `${title}, ${plural(visited, "place")}`);
		const bar = button.createSpan({ cls: "wd-pick-bar" });
		bar.setAttribute("aria-hidden", "true");
		bar.title = "Midnight to midnight. Color marks time away from the main place.";
		for (const stay of staySegments(data, period.key, 0).stays) {
			const part = bar.createSpan({ cls: mainVisits.has(stay.visit) ? "is-main" : "" });
			part.style.left = `${(stay.start * 100).toFixed(2)}%`;
			part.style.width = `${((stay.end - stay.start) * 100).toFixed(2)}%`;
		}
	}
	return key => {
		for (const [candidate, button] of buttons) button.setAttribute("aria-pressed", String(candidate === key));
		// Scroll the row, never the note.
		const button = buttons.get(key);
		if (!button || row.scrollWidth <= row.clientWidth) return;
		if (button.offsetLeft < row.scrollLeft) row.scrollLeft = button.offsetLeft;
		else if (button.offsetLeft + button.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = button.offsetLeft + button.offsetWidth - row.clientWidth;
	};
}
