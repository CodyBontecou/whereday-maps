import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App } from 'obsidian';
import type { TileLayer } from 'leaflet';
import { loadExports, resolveExportPaths } from '../src/data-loader';
import { visitKey } from '../src/journal';
import { JournalRepository } from '../src/journal-repository';
import { samePicture, watchTiles, TILES_REFUSED, TILES_UNREACHABLE } from '../src/render/tile-health';
import { ExportShape, Visit } from '../src/types';
import { Element } from './host/element';

const visit = (extra: Partial<Visit> = {}): Visit => ({ latitude: 10, longitude: 20, arrivedAt: '2026-05-04T10:00:00Z', departedAt: '2026-05-04T11:00:00Z', durationMinutes: 60, locationName: 'Invented Place', ...extra });
const good = (extra: Partial<Visit> = {}) => JSON.stringify({ visits: [visit(extra)], exportDate: '2026-05-04T12:00:00Z' });
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise<void>(resolve => setImmediate(resolve)); };

function vault(files: Map<string, string>) {
  const folder = (p: string) => [...files.keys()].some(f => f.startsWith(`${p}/`));
  return { vault: {
    configDir: '.obsidian',
    adapter: {
      stat: async (p: string) => files.has(p) ? { type: 'file' } : folder(p) ? { type: 'folder' } : null,
      exists: async (p: string) => files.has(p) || folder(p) || p.startsWith('.obsidian') && !p.endsWith('.json') && !p.endsWith('.bak'),
      list: async (p: string) => ({ files: [...files.keys()].filter(f => f.startsWith(`${p}/`)), folders: [] }),
      read: async (p: string) => { const raw = files.get(p); if (raw === undefined) throw new Error('missing'); return raw; },
      write: async (p: string, raw: string) => { files.set(p, raw); },
    },
    createFolder: async () => {},
  } } as unknown as App;
}

test('a folder or glob skips files that are not exports, says which, and keeps them out of the sources', async () => {
  const app = vault(new Map([['exports/a.json', good()], ['exports/README.md', '# About these files\n'], ['exports/half.json', '{"visits":[']]));
  for (const source of ['exports', 'exports/*']) {
    const data = await loadExports(app, [source]);
    assert.equal(data.visits?.length, 1);
    assert.deepEqual(data.sourcePaths, ['exports/a.json']);
    assert.deepEqual(data.receipt?.skipped?.map(s => s.path).sort(), ['exports/README.md', 'exports/half.json']);
    assert.ok(data.receipt?.skipped?.every(s => s.reason.length > 0));
  }
  assert.equal((await resolveExportPaths(app, ['exports'])).length, 3);
});

test('a file the block names still has to load, even when a folder also finds it', async () => {
  const app = vault(new Map([['exports/a.json', good()], ['exports/half.json', '{']]));
  await assert.rejects(loadExports(app, ['exports/a.json', 'exports/half.json']), /Invalid JSON/);
  await assert.rejects(loadExports(app, ['exports', 'exports/half.json']), /Invalid JSON/);
  await assert.rejects(loadExports(app, ['exports/missing.json']), /File not found/);
});

test('a folder with nothing readable shows the reason instead of an empty map', async () => {
  await assert.rejects(loadExports(vault(new Map([['exports/half.json', '{']])), ['exports']), /Invalid JSON/);
});

test('the block lists skipped files, and a file that breaks after loading keeps the last good view', async () => {
  const { MapRenderChild } = await import('../src/render/map-block');
  const { DEFAULT_SETTINGS } = await import('../src/settings');
  const files = new Map([['exports/a.json', good()], ['exports/b.json', good({ latitude: 11 })], ['exports/README.md', '# Notes\n']]);
  const parent = new Element('div');
  const old = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {} } });
  const renderer = new MapRenderChild(parent as unknown as HTMLElement, vault(files), DEFAULT_SETTINGS, { source: 'exports', show_receipt: true }, {} as never);
  const text = () => parent.all().map(e => e.textContent).join('\n');
  const refresh = async () => { parent.all().find(e => e.tag === 'button' && e.textContent === 'Refresh exports')!.dispatch('click'); await settle(); };
  try {
    renderer.onload(); await settle();
    assert.match(text(), /Skipped 1 file/); assert.match(text(), /exports\/README\.md/); assert.match(text(), /exports\/b\.json · 1 visits/);
    files.set('exports/b.json', '{'); await refresh();
    assert.match(text(), /last successful snapshot. exports\/b\.json/); assert.match(text(), /exports\/b\.json · 1 visits/);
    files.set('exports/b.json', good({ latitude: 11 })); await refresh();
    assert.doesNotMatch(text(), /last successful snapshot/);
  } finally { renderer.onunload(); if (old) Object.defineProperty(globalThis, 'window', old); else Reflect.deleteProperty(globalThis, 'window'); }
});

const statePath = '.obsidian/plugins/iso-me-maps/journal-state.json';
test('a journal file synced from another device is kept by the next save here', async () => {
  const files = new Map<string, string>(), here = new JournalRepository(vault(files)), there = new JournalRepository(vault(files));
  const a = visit(), b = visit({ arrivedAt: '2026-05-05T10:00:00Z' }), c = visit({ arrivedAt: '2026-05-06T10:00:00Z' });
  await here.load(); await here.review(a, 'from here', true);
  await there.load(); await there.review(b, 'from there', true);
  await here.review(c, 'here again', true);
  const saved = JSON.parse(files.get(statePath)!);
  assert.deepEqual(Object.values<{ note: string }>(saved.reviews).map(r => r.note).sort(), ['from here', 'from there', 'here again']);
  await there.load(); assert.equal(there.snapshot.reviews[visitKey(c)].note, 'here again');
});

test('a half-synced journal file is never overwritten, and a vanished one is written back', async () => {
  const files = new Map<string, string>(), store = new JournalRepository(vault(files)), a = visit(), b = visit({ arrivedAt: '2026-05-05T10:00:00Z' });
  await store.review(a, 'kept', true); const whole = files.get(statePath)!;
  files.set(statePath, whole.slice(0, 20));
  await store.load(); assert.equal(store.snapshot.reviews[visitKey(a)].note, 'kept');
  await assert.rejects(store.review(b, 'second', true)); assert.equal(files.get(statePath), whole.slice(0, 20));
  files.delete(statePath); await store.review(b, 'second', true);
  assert.equal(Object.keys(JSON.parse(files.get(statePath)!).reviews).length, 2);
});

test('visit IDs adopted while viewing survive the re-read before a save', async () => {
  const files = new Map<string, string>(), store = new JournalRepository(vault(files)), plain = visit(), withId = visit({ id: 'stable' });
  await store.review(plain, 'before IDs', true); await store.load(); store.adoptVisitIds([withId] as ExportShape['visits'] & Visit[]);
  await store.review(visit({ arrivedAt: '2026-05-05T10:00:00Z' }), 'other', true);
  assert.equal(JSON.parse(files.get(statePath)!).reviews[visitKey(withId)].note, 'before IDs');
});

function fakeLayer() {
  const handlers = new Map<string, (event?: unknown) => void>();
  const add = (name: string, fn: (event?: unknown) => void) => { handlers.set(name, fn); };
  return { layer: { on: add, once: add } as unknown as TileLayer, fire: (name: string, src?: string) => handlers.get(name)!({ tile: { src } }) };
}
const picture = (seed: number, colours = 200) => Uint8ClampedArray.from({ length: 4000 }, (_, i) => i % 4 === 0 ? (i / 4) % colours : seed);
const OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
async function problems(url: string, tiles: Record<string, Uint8ClampedArray>, errors = 0) {
  const { layer, fire } = fakeLayer(), seen: string[] = []; let reads = 0;
  watchTiles(layer, url, message => seen.push(message), tile => { reads++; return tiles[tile.src]; });
  for (const src of Object.keys(tiles)) fire('tileload', src);
  for (let i = 0; i < errors; i++) fire('tileerror');
  fire('load'); await settle();
  return { seen, reads };
}

test('a refused OpenStreetMap basemap is reported; real, blank and other maps are not', async () => {
  assert.deepEqual((await problems(OSM, { a: picture(1), b: picture(1) })).seen, [TILES_REFUSED]);
  assert.deepEqual((await problems(OSM, { a: picture(1), b: picture(2) })).seen, []);
  assert.deepEqual((await problems(OSM, { a: picture(1, 3), b: picture(1, 3) })).seen, []);
  assert.deepEqual(await problems('https://example.invalid/{z}', { a: picture(1), b: picture(1) }), { seen: [], reads: 0 });
  assert.equal(samePicture(picture(1), picture(1).slice(4)), false);
});

test('tiles that all fail are reported; a few gaps are not', async () => {
  assert.deepEqual((await problems(OSM, {}, 4)).seen, [TILES_UNREACHABLE]);
  assert.deepEqual((await problems('https://example.invalid/{z}', { a: picture(1) }, 3)).seen, []);
});
