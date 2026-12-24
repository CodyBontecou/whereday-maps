import * as L from "leaflet";
import { safeAttribution } from "./attribution";
import { watchTiles } from "./tile-health";
import type { TileLayerConfig } from "../settings";

/** The only tile-layer creation boundary. Disabled maps never invoke Leaflet's
 * tile factory, even if a stale URL is present in saved settings. */
export function addBasemap(map: L.Map, config: TileLayerConfig, onProblem?: (message: string) => void): L.TileLayer | null {
	if (!config.enabled) return null;
	const layer = L.tileLayer(config.url, {
		attribution: safeAttribution(config.attribution),
		maxZoom: 19,
	});
	if (onProblem) watchTiles(layer, config.url, onProblem);
	return layer.addTo(map);
}
