import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App, MarkdownPostProcessorContext, PluginManifest } from 'obsidian';
import WheredayPlugin from '../src/main';
import { quietStreets, resolveStyle } from '../src/look';
import { groupPlaces, mapPeriods, placeTimes, spanLabel, visitMinutes, dayPeriod } from '../src/places';
import { parseBlockConfig } from '../src/parser';
import { hiddenMarkers } from '../src/render/visits';
import { MapRenderChild } from '../src/render/map-block';
import { DEFAULT_SETTINGS, getProvider, OLD_MARKER_COLOR, OLD_ROUTE_COLOR } from '../src/settings';
import type { BlockConfig, ExportShape, Visit } from '../src/types';
import { Element } from './host/element';
import { markers, routeCalls } from './host/leaflet';
import { setPluginData } from './host/obsidian';

// Invented places; local times, so the tests hold in any timezone.
const at = (y: number, m: number, d: number, h: number) => new Date(y, m, d, h).toISOString();
const stay = (from: string, until: string | null, latitude: number, locationName: string | null = null, extra: Partial<Visit> = {}): Visit => ({ latitude, longitude: 20, arrivedAt: from, departedAt: until, locationName, ...extra });
const week: ExportShape = { points: [], visits: [
  stay(at(2026, 4, 4, 20), at(2026, 4, 5, 8), 10, 'Home'),
  stay(at(2026, 4, 5, 9), at(2026, 4, 5, 11), 10.02, 'Cafe'),
  stay(at(2026, 4, 5, 12), at(2026, 4, 6, 9), 10.0001, 'Home'),
  stay(at(2026, 4, 6, 10), at(2026, 4, 6, 13), 10.04),
] };

test('places: drift is one place, different names stay apart, unnamed visits join a named neighbour', () => {
  const places = groupPlaces([...week.visits!, stay(at(2026, 4, 7, 1), at(2026, 4, 7, 2), 10.0002), stay(at(2026, 4, 7, 3), at(2026, 4, 7, 4), 10.0001, 'Bakery downstairs')]);
  assert.deepEqual(places.map(p => [p.rank, p.name, p.visits.length]), [[1, 'Home', 3], [2, null, 1], [3, 'Cafe', 1], [4, 'Bakery downstairs', 1]]);
  assert.equal(groupPlaces([stay(at(2026, 4, 4, 1), null, 89.9), stay('nonsense', null, 1)]).length, 1);
});

test('time per day is clipped at midnight, and an open visit uses its own duration or the snapshot', () => {
  const [home, park, cafe] = placeTimes(groupPlaces(week.visits!), dayPeriod('2026-05-05'));
  assert.deepEqual([home.minutes, home.visits.length, park.visits.length, cafe.minutes], [20 * 60, 2, 0, 120]);
  assert.equal(visitMinutes(stay(at(2026, 4, 4, 1), null, 1, null, { durationMinutes: 45 }), at(2026, 4, 9, 1)), 45);
  assert.equal(visitMinutes(stay(at(2026, 4, 4, 1), null, 1), at(2026, 4, 4, 3)), 120);
  assert.equal(visitMinutes(stay(at(2026, 4, 4, 1), null, 1)), 0);
  assert.deepEqual([0, 0.4, 59, 158, 180, 1440, 6000].map(spanLabel), ['under 1 min', 'under 1 min', '59 min', '2 h 38 min', '3 h', '24 h', '100 h']);
});

test('the picker offers days, then months, then years, only where something was recorded', () => {
  const keys = (data: ExportShape, from?: string, until?: string) => { const p = mapPeriods(data, from, until); return [p.unit, p.items.map(i => i.key)]; };
  assert.deepEqual(keys(week), ['day', ['2026-05-04', '2026-05-05', '2026-05-06']]);
  assert.deepEqual(keys(week, '2026-05-05', '2026-05-05'), ['day', ['2026-05-05']], 'an overnight stay adds no day outside the block');
  assert.deepEqual(keys({ points: [], visits: [stay(at(2026, 4, 1, 1), at(2026, 4, 4, 0), 1)] }), ['day', ['2026-05-01', '2026-05-02', '2026-05-03']], 'a long stay fills its days, not the one it ends at midnight');
  const far = (y: number, m: number) => stay(at(y, m, 3, 1), at(y, m, 3, 2), 1);
  assert.deepEqual(keys({ points: [], visits: [far(2025, 10), far(2026, 0), far(2026, 4)] }), ['month', ['2025-11', '2026-01', '2026-05']]);
  const years = mapPeriods({ points: [], visits: [far(2016, 0), far(2019, 11), far(2024, 5)] });
  assert.deepEqual([years.unit, years.items.map(i => i.key)], ['year', ['2016', '2019', '2024']]);
  assert.equal(years.items[1].start, new Date(2019, 0, 1).getTime()); assert.equal(years.items[1].end, new Date(2020, 0, 1).getTime());
  assert.deepEqual(keys({ visits: null, points: null }), ['day', []]);
});

test('style: the block wins, old appearance values still work, and the journal keeps its look', () => {
  assert.equal(resolveStyle({}), 'default'); assert.equal(resolveStyle({}, 'field-notes'), 'field-notes');
  assert.equal(resolveStyle({ style: 'default', appearance: 'whereday' }, 'field-notes'), 'default');
  assert.equal(resolveStyle({ appearance: 'whereday' }), 'field-notes'); assert.equal(resolveStyle({ appearance: 'native' }, 'field-notes'), 'default');
  assert.equal(resolveStyle({ journal: true }), 'field-notes'); assert.equal(resolveStyle({ journal: true, style: 'default' }), 'default');
  assert.deepEqual(parseBlockConfig('style: field-notes\nstreets: color\npicker: no\nshow_caption: false'), { style: 'field-notes', streets: 'color', picker: false, show_caption: false });
  assert.deepEqual(parseBlockConfig('style: neon\nstreets: pink'), {});
});

test('only plain street maps are recolored, unless a block asks', () => {
  const quiet = (id: Parameters<typeof getProvider>[0], block?: 'quiet' | 'color', setting?: 'quiet' | 'color') => quietStreets(getProvider(id).url, block, setting);
  assert.deepEqual(['osm', 'carto-voyager', 'carto-positron', 'carto-dark-matter', 'opentopomap', 'esri-world-imagery', 'custom'].map(id => quiet(id as 'osm')), [true, true, true, false, false, false, false]);
  assert.equal(quiet('osm', undefined, 'color'), false); assert.equal(quiet('osm', 'color'), false); assert.equal(quiet('opentopomap', 'quiet', 'color'), true);
});

test('saved old default colors give way to the accent once; chosen colors stay', async () => {
  const load = async (data: object) => { setPluginData(data); const plugin = new WheredayPlugin({} as App, { id: 'iso-me-maps' } as PluginManifest); await plugin.loadSettings(); return plugin.settings; };
  const old = await load({ tileProvider: 'none', markerColor: OLD_MARKER_COLOR, routeColor: OLD_ROUTE_COLOR });
  assert.deepEqual([old.markerColor, old.routeColor, old.accentMigrated], ['', '', true]);
  const mixed = await load({ tileProvider: 'none', markerColor: '#ff0000', routeColor: OLD_ROUTE_COLOR });
  assert.deepEqual([mixed.markerColor, mixed.routeColor], ['#ff0000', '']);
  assert.equal((await load({ tileProvider: 'none', markerColor: OLD_MARKER_COLOR, accentMigrated: true })).markerColor, OLD_MARKER_COLOR);
});

test('markers under a bigger one are left out until there is room', () => {
  const m = (x: number, radius: number, here = true) => ({ layer: {} as never, at: [0, x] as [number, number], radius, here });
  const all = [m(1, 5), m(0, 18), m(3, 5), m(3.1, 9, false)];
  const hidden = (zoom: number) => all.map((_, i) => i).filter(i => hiddenMarkers(all, ([y, x]) => ({ x: x * zoom, y })).has(all[i]));
  assert.deepEqual(hidden(10), [0, 3]); assert.deepEqual(hidden(100), []);
});

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
async function show(data: ExportShape, cfg: BlockConfig = {}, settings = DEFAULT_SETTINGS) {
  const parent = new Element('div'), app = { vault: { adapter: { stat: async () => ({ type: 'file' }), read: async () => JSON.stringify(data) } } } as unknown as App;
  const child = new MapRenderChild(parent as unknown as HTMLElement, app, settings, { source: 'week.json', ...cfg }, { sourcePath: 'QA.md' } as MarkdownPostProcessorContext);
  markers.length = 0; child.onload(); await settle();
  const buttons = () => parent.all().filter(e => e.cls === 'wd-pick');
  const caption = () => parent.all().find(e => e.cls === 'wd-caption')?.children.map(c => c.textContent);
  return { parent, child, buttons, caption };
}

test('choosing a day updates the caption, greys the other places and goes back to all', async () => {
  const { child, buttons, caption } = await show(week);
  assert.deepEqual(buttons().map(b => b.attributes['aria-pressed']), ['true', 'false', 'false', 'false']);
  assert.equal(caption()![1], '3 places'); assert.equal(markers.length, 3);
  markers.length = 0; buttons()[2].dispatch('click');
  assert.deepEqual(buttons().map(b => b.attributes['aria-pressed']), ['false', 'false', 'true', 'false']);
  assert.match(caption()![0], /Tuesday/); assert.equal(caption()![1], '2 places');
  assert.deepEqual(markers.map(m => (m.options as { fillColor: string }).fillColor === '#8a8a8f'), [true, false, false], 'unvisited places are drawn first, in grey');
  buttons()[0].dispatch('click'); assert.equal(caption()![1], '3 places');
  assert.equal((await show(week, { picker: false, show_caption: false })).caption(), undefined);
  child.onunload();
});

test('field notes numbers places by time and lists the chosen day', async () => {
  const { parent, child, buttons } = await show(week, { style: 'field-notes' });
  assert.ok(parent.cls.includes('wd-appearance'));
  const rows = () => parent.all().filter(e => e.tag === 'li').map(e => e.children.map(c => c.textContent));
  assert.deepEqual(rows(), [['1', 'Home', '33 h'], ['2', 'Unnamed place', '3 h'], ['3', 'Cafe', '2 h']]);
  buttons()[2].dispatch('click'); assert.deepEqual(rows(), [['1', 'Home', '20 h'], ['3', 'Cafe', '2 h']]);
  child.onunload();
});

test('a long history offers years and leaves routes off unless asked', async () => {
  const points = [2016, 2020, 2024].flatMap(y => [1, 1.1].map(h => ({ latitude: 10 + h, longitude: 20, timestamp: at(y, 5, 1, h) })));
  const history: ExportShape = { points, visits: [2016, 2020, 2024].map(y => stay(at(y, 5, 1, 3), at(y, 5, 1, 4), 10)) };
  routeCalls.length = 0;
  const { child, buttons, caption } = await show(history);
  assert.deepEqual(buttons().map(b => b.attributes['aria-label']), ['All 3 years', '2016', '2020', '2024']);
  assert.deepEqual(caption(), ['2016 – 2024', '3 visits to 1 place']);
  buttons()[2].dispatch('click'); assert.deepEqual(caption(), ['2020', '1 visit to 1 place']);
  assert.ok(!routeCalls.includes('polyline')); child.onunload();
});

test('a chosen marker color is used in the default style and left out of field notes', async () => {
  const settings = { ...DEFAULT_SETTINGS, markerColor: '#ff0000' };
  assert.equal((await show(week, {}, settings)).parent.style['--wd-on'], '#ff0000');
  assert.equal((await show(week, { style: 'field-notes' }, settings)).parent.style['--wd-on'], undefined);
});

test('time per place counts only the days between from and until', async () => {
  const trip: ExportShape = { points: null, visits: [stay(at(2026, 7, 1, 0), at(2026, 9, 17, 0), 10), { ...stay(at(2026, 9, 9, 10), at(2026, 9, 9, 13), 11), locationName: 'Cafe' }] };
  const { parent, child } = await show(trip, { style: 'field-notes', from: '2026-10-08', until: '2026-10-10' });
  assert.deepEqual(parent.all().filter(e => e.tag === 'li').map(e => e.children[2].textContent), ['72 h', '3 h']);
  child.onunload();
});
