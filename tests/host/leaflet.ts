// Records rendering boundaries without starting a browser or network.
export const markers: { coordinate: unknown; options?: unknown; popup?: string; target?: unknown }[] = [];
export function circleMarker(coordinate: unknown, options: unknown) {
  const entry = { coordinate, options, popup: undefined as string | undefined, target: undefined as unknown };
  markers.push(entry);
  const marker = {
    bindPopup(popup: string) { entry.popup = popup; return marker; },
    addTo(target: unknown) { entry.target = target; return marker; },
    setLatLng(value: unknown) { entry.coordinate = value; return marker; },
    openPopup() { return marker; },
  };
  return marker;
}
export const maps: { removed: boolean; views: unknown[]; container: unknown }[] = [];
export function map(container: unknown, _options: unknown) {
  const state = { removed: false, views: [] as unknown[], container };
  maps.push(state);
  return {
    getContainer: () => container,
    setView: (...args: unknown[]) => { state.views.push(args); },
    fitBounds: (...args: unknown[]) => { state.views.push(args); },
    panTo: (...args: unknown[]) => { state.views.push(args); },
    invalidateSize() {}, on() {}, latLngToLayerPoint: ([y, x]: [number, number]) => ({ x: x * 1000, y: y * 1000 }),
    getBounds: () => ({ contains: () => true }), getBoundsZoom: () => 10, getZoom: () => 10,
    remove() { state.removed = true; },
  };
}
export function marker(coordinate: unknown, options: { icon?: { html?: string; className?: string } }) {
  return Object.assign(circleMarker(coordinate, options), {});
}
export function divIcon(options: unknown) { return options; }
export function layerGroup() {
  const layer = { addTo(_map: unknown) { return layer; }, clearLayers() {}, addLayer() {}, removeLayer() {}, hasLayer: () => true };
  return layer;
}
export function latLngBounds(coordinates: unknown) { return coordinates; }
// Fail loudly if a summary-only rendering path attempts to manufacture tracks.
export const routeCalls: string[] = [];
export function polyline() { routeCalls.push('polyline'); throw new Error('Unexpected track rendering in endpoint/lifecycle test'); }
export function latLng() { routeCalls.push('latLng'); throw new Error('Unexpected track distance calculation in endpoint/lifecycle test'); }
export const tileRequests: { url: string; options: unknown; map?: unknown }[] = [];
export function tileLayer(url: string, options: unknown) {
  const request = { url, options, map: undefined as unknown };
  tileRequests.push(request);
  const layer = { on() { return layer; }, once() { return layer; }, addTo(map: unknown) { request.map = map; return layer; } };
  return layer;
}
