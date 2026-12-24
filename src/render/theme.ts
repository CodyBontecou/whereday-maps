/** Read the theme from the window the element is in, so popout windows are right too. */
export function isDark(el: HTMLElement): boolean {
	return el.ownerDocument.body.classList.contains("theme-dark");
}
