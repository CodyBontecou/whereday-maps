import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App } from 'obsidian';
import type * as L from 'leaflet';
import { preprocessSources } from '../src/data-loader';
import { emptyJournalState, legacyVisitKey, visitKey } from '../src/journal';
import { JournalRepository } from '../src/journal-repository';
import { mergeExports } from '../src/merge-exports';
import { safeAttribution } from '../src/render/attribution';
import { addBasemap } from '../src/render/basemap';
import { renderOutlierMarkers } from '../src/render/outliers';
import { TILE_PROVIDERS } from '../src/settings';
import type { ExportShape, Visit } from '../src/types';
import { markers, tileRequests } from './host/leaflet';

test('attribution keeps text, entities and web links but no other markup', () => {
  for (const provider of TILE_PROVIDERS) assert.equal(safeAttribution(provider.attribution), provider.attribution);
  assert.equal(safeAttribution('<img src=x onerror="alert(1)">Tiles <b>by</b> me'), 'Tiles by me');
  assert.equal(safeAttribution('<a href="https://a.example/?x=1&y=2" onclick="alert(1)">A</a>'), '<a href="https://a.example/?x=1&amp;y=2">A</a>');
  assert.equal(safeAttribution('<a href="javascript:alert(1)">A</a>'), 'A');
  assert.equal(safeAttribution(`<a href='https://a.example/"onmouseover="alert(1)'>A`), '<a href="https://a.example/&quot;onmouseover=&quot;alert(1)">A</a>');
  for (const hostile of ['<img src=x onerror=alert(1)', '<<img src=x onerror=alert(1)>', '<scr<b>ipt>alert(1)</script>', '<svg/onload=alert(1)>', '<a title=">" href="https://a.example"><img src=x onerror=alert(1)>']) {
    assert.doesNotMatch(safeAttribution(hostile).replace(/<a href="https?:[^"<>]*">|<\/a>/g, ''), /[<>]/, hostile);
  }
  addBasemap({} as L.Map, { enabled: true, url: 'https://a.example/{z}', attribution: '<img src=x onerror=alert(1)>Mine' });
  assert.equal((tileRequests[tileRequests.length - 1].options as { attribution: string }).attribution, 'Mine');
});

test('outlier popups escape the exported timestamp', () => {
  renderOutlierMarkers({} as L.LayerGroup, [{ latitude: 1, longitude: 2, timestamp: 'Dec 1 2026 (<img src=x onerror=alert(1)>)', isOutlier: true }], 'red');
  assert.doesNotMatch(markers[markers.length - 1].popup!, /<img/);
});

test('naming the exports folder as the source reads that folder', () => {
  assert.deepEqual(preprocessSources(['Whereday'], { exportsFolder: 'Whereday' }), ['Whereday']);
  assert.deepEqual(preprocessSources(['Whereday/'], { exportsFolder: '/Whereday/' }), ['Whereday/']);
  assert.deepEqual(preprocessSources(['day.json'], { exportsFolder: 'Whereday' }), ['Whereday/day.json']);
});

const visit = (extra: Partial<Visit> = {}): Visit => ({ latitude: 1, longitude: 2, arrivedAt: '2026-12-01T10:00:00.000Z', departedAt: null, locationName: 'Cafe', ...extra });
const file = (visits: Visit[], exportDate?: string): ExportShape => ({ visits, points: null, exportDate });
const open = visit(), closed = visit({ departedAt: '2026-12-01T12:00:00.000Z', durationMinutes: 120 });
const merge = (...files: ExportShape[]) => mergeExports(files, files.map((_, i) => `${i}.json`));

test('a visit exported while open and again when finished counts once, in either order', () => {
  for (const [a, b] of [[open, closed], [{ ...open, id: 'v1' }, { ...closed, id: 'v1' }]]) {
    for (const files of [[file([a]), file([b])], [file([b]), file([a])], [file([b], '2026-12-02T00:00:00Z'), file([a], '2026-12-01T11:00:00Z')]]) {
      const merged = merge(...files);
      assert.equal(merged.visits?.length, 1);
      assert.equal(merged.visits![0].durationMinutes, 120);
      assert.equal(merged.receipt?.revisedVisits, 1);
    }
  }
});

test('an older export without IDs joins the newer record and keeps its ID', () => {
  const renamed = { ...closed, id: 'v1', latitude: 1.5, originalLatitude: 1, originalLongitude: 2, locationName: 'Bakery' };
  const merged = merge(file([renamed], '2026-12-03T00:00:00Z'), file([open], '2026-12-01T11:00:00Z'), file([closed], '2026-12-02T00:00:00Z'));
  assert.deepEqual(merged.visits, [renamed]);
  assert.equal(merge(file([{ ...open, id: 'v1' }]), file([closed])).visits![0].id, 'v1');
});

test('distinct or unorderable visits stay separate', () => {
  assert.equal(merge(file([{ ...open, id: 'a' }]), file([{ ...closed, id: 'b' }])).visits?.length, 2);
  assert.equal(merge(file([open, closed])).visits?.length, 2, 'rows of one file are not merged by position');
  assert.equal(merge(file([open]), file([visit({ latitude: 5, departedAt: closed.departedAt })])).visits?.length, 2);
  const conflict = merge(file([closed]), file([{ ...closed, locationName: 'Bakery' }]));
  assert.equal(conflict.visits?.length, 2);
  assert.equal(conflict.receipt?.conflictingVisits, 1);
});

test('assignments and reviews saved without IDs follow the visit to its ID', async () => {
  const v = { ...closed, id: 'v1' };
  const saved = { ...emptyJournalState(), sections: {}, places: [{ id: 'p', title: 'Cafe', aliases: [], visitKeys: [legacyVisitKey(v), 'legacy:other'], path: 'Places/Cafe' }], reviews: { [legacyVisitKey(v)]: { note: 'Mine', reviewedAt: '2026-12-02T00:00:00Z' } } };
  const store = new JournalRepository({ vault: { configDir: '.obsidian', adapter: { exists: async () => true, read: async () => JSON.stringify(saved) } } } as unknown as App);
  await store.load();
  store.adoptVisitIds([v]); store.adoptVisitIds([v]);
  assert.deepEqual(store.snapshot.places[0].visitKeys, [visitKey(v), 'legacy:other']);
  assert.deepEqual(Object.keys(store.snapshot.reviews), [visitKey(v)]);
});
