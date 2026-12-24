import type * as L from "leaflet";

const SWITCH = "Your visits and routes still work. Choose another map style in Settings → Whereday Maps, or set tile_provider in this block.";
export const TILES_UNREACHABLE = `Map tiles could not load. You may be offline, or the tile provider may be unavailable. ${SWITCH}`;
export const TILES_REFUSED = `OpenStreetMap is refusing map tiles for Obsidian. ${SWITCH}`;

type Pixels = Uint8ClampedArray;
type ReadTile = (tile: HTMLImageElement) => Pixels;
/** Read a tile that is already on screen. Nothing is downloaded again. */
const readTile: ReadTile = tile => {
	const canvas = createEl("canvas");
	canvas.width = tile.naturalWidth; canvas.height = tile.naturalHeight;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Canvas unavailable");
	context.drawImage(tile, 0, 0);
	return context.getImageData(0, 0, canvas.width, canvas.height).data;
};
export function isOpenStreetMap(url: string): boolean {
	return /^https:\/\/([^/]+\.)?tile\.openstreetmap\.org\//.test(url);
}
/** OSM answers a refused request with a normal "Access blocked" picture, not an error, so two different
 * places come back as the same picture. Empty sea or land also repeats, but in only a few colours. */
export function samePicture(a: Pixels, b: Pixels): boolean {
	if (a.length !== b.length || !a.every((value, i) => value === b[i])) return false;
	const colours = new Set<number>();
	for (let i = 0; i + 3 < a.length && colours.size <= 16; i += 4) colours.add((a[i] << 16) | (a[i + 1] << 8) | a[i + 2]);
	return colours.size > 16;
}

/** Report a basemap that is missing or refused. Checks the first full view only. */
export function watchTiles(layer: L.TileLayer, url: string, onProblem: (message: string) => void, read: ReadTile = readTile): void {
	const loaded = new Map<string, HTMLImageElement>();
	let failed = 0;
	layer.on("tileload", (event: { tile: HTMLImageElement }) => { loaded.set(event.tile.src, event.tile); });
	layer.on("tileerror", () => { failed++; });
	layer.once("load", () => {
		if (!loaded.size) { if (failed) onProblem(TILES_UNREACHABLE); return; }
		const [first, second] = loaded.values();
		if (!second || !isOpenStreetMap(url)) return;
		try { if (samePicture(read(first), read(second))) onProblem(TILES_REFUSED); }
		catch { /* the check is best-effort; the map is already drawn */ }
	});
}
