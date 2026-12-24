/** Read the theme from the window the element is in, so popout windows are right too. */
export function isDark(el: HTMLElement): boolean {
	return el.ownerDocument.body.classList.contains("theme-dark");
}

/** Leaflet can draw on a canvas, which can't read CSS variables. Let the browser work out the color. */
export function cssColor(el: HTMLElement, variable: string, fallback: string): string {
	const view = el.ownerDocument.defaultView;
	if (!view) return fallback;
	const probe = el.createSpan({ cls: "wd-probe" });
	probe.style.setProperty("color", `var(${variable})`);
	const color = view.getComputedStyle(probe).color;
	probe.remove();
	return color || fallback;
}
