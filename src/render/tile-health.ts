import type * as L from "leaflet";

const SWITCH = "Your visits and routes still work. Choose another map style in Settings → Whereday Maps, or set tile_provider in this block.";
export const TILES_UNREACHABLE = `Map tiles could not load. You may be offline, or the tile provider may be unavailable. ${SWITCH}`;
export const TILES_REFUSED = `OpenStreetMap is refusing map tiles for Obsidian. ${SWITCH}`;

type ReadTile = (url: string) => Promise<ArrayBuffer>;
const readTile: ReadTile = async url => {
	const response = await fetch(url, { cache: "force-cache", credentials: "omit" });
	if (!response.ok) throw new Error(String(response.status));
	return response.arrayBuffer();
};
function isOpenStreetMap(url: string): boolean {
	return /^https:\/\/([^/]+\.)?tile\.openstreetmap\.org\//.test(url);
}
/** OSM answers a refused request with a normal "Access blocked" picture, not an error, so two different
 * places come back as the same picture. Empty sea or land also repeats, but as a tiny single-colour file. */
export function samePicture(a: ArrayBuffer, b: ArrayBuffer): boolean {
	if (a.byteLength !== b.byteLength || a.byteLength < 1500) return false;
	const x = new Uint8Array(a), y = new Uint8Array(b);
	return x.every((value, i) => value === y[i]);
}

/** Report a basemap that is missing or refused. Checks the first full view only. */
export function watchTiles(layer: L.TileLayer, url: string, onProblem: (message: string) => void, read: ReadTile = readTile): void {
	const loaded = new Set<string>();
	let failed = 0;
	layer.on("tileload", (event: L.TileEvent) => { loaded.add((event.tile as HTMLImageElement).src); });
	layer.on("tileerror", () => { failed++; });
	layer.once("load", () => {
		if (!loaded.size) { if (failed) onProblem(TILES_UNREACHABLE); return; }
		const [first, second] = loaded;
		if (!second || !isOpenStreetMap(url)) return;
		// Both tiles are already on screen, so this normally reads them from the browser cache.
		void Promise.all([read(first), read(second)])
			.then(([a, b]) => { if (samePicture(a, b)) onProblem(TILES_REFUSED); })
			.catch(() => { /* the check is best-effort; the map is already drawn */ });
	});
}
