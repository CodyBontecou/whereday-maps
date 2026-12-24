import { BlockConfig } from "./types";

export type MapStyle = "default" | "field-notes";
export type StreetStyle = "quiet" | "color";

/** A block's `style` wins, then the older `appearance`, then the journal's own look, then the vault setting. */
export function resolveStyle(cfg: Pick<BlockConfig, "style" | "appearance" | "journal" | "view">, setting: MapStyle = "default"): MapStyle {
	if (cfg.style) return cfg.style;
	if (cfg.appearance) return cfg.appearance === "whereday" ? "field-notes" : "default";
	return cfg.journal && !cfg.view ? "field-notes" : setting;
}

const STREET_TILES = [/tile\.openstreetmap\.org\//, /basemaps\.cartocdn\.com\/.*(voyager|light)/];
/** Only plain street maps are recoloured: satellite, terrain, dark and custom maps were picked for how they look. */
export function quietStreets(url: string, block: StreetStyle | undefined, setting: StreetStyle = "quiet"): boolean {
	return block ? block === "quiet" : setting === "quiet" && STREET_TILES.some(pattern => pattern.test(url));
}
