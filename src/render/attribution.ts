const escapeText = (value: string): string => value
	.replace(/&(?!(?:[a-z][a-z0-9]*|#\d+|#x[0-9a-f]+);)/gi, "&amp;")
	.replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Leaflet inserts attribution as HTML, and it can come from a note. Keep text,
 * entities and http(s) links; every other tag and attribute is dropped. */
export function safeAttribution(html: string): string {
	let out = "", open = false;
	for (const part of html.split(/(<\/?[a-z][^<>]*>)/i)) {
		if (/^<\/a\s*>$/i.test(part)) {
			if (open) { out += "</a>"; open = false; }
		} else if (/^<a\s/i.test(part)) {
			const href = part.match(/\shref\s*=\s*(?:"(https?:\/\/[^"]*)"|'(https?:\/\/[^']*)')/i);
			if (href && !open) { out += `<a href="${escapeText(href[1] ?? href[2])}">`; open = true; }
		} else if (!/^<\/?[a-z][^<>]*>$/i.test(part)) out += escapeText(part);
	}
	return open ? `${out}</a>` : out;
}
