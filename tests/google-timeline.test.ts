import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App, MarkdownPostProcessorContext } from 'obsidian';
import { loadExports } from '../src/data-loader';
import { googleTimelineKind, parseGoogleTimeline } from '../src/google-timeline-parser';
import { trackSegments } from '../src/journal';
import { MapRenderChild } from '../src/render/map-block';
import { renderPlaceMarkers } from '../src/render/visits';
import { groupPlaces, placeTimes } from '../src/places';
import { computeStats } from '../src/render/stats-bar';
import { DEFAULT_SETTINGS } from '../src/settings';
import { Element } from './host/element';
import { markers } from './host/leaflet';

// Invented coordinates in the shapes Google's exports use.
const android = {
  semanticSegments: [
    { startTime: '2024-04-03T08:00:00.000+02:00', endTime: '2024-04-03T10:00:00.000+02:00', timelinePath: [
      { point: '10.0000000°, 20.0000000°', time: '2024-04-03T08:14:00.000+02:00' },
      { point: '10.0010000°, 20.0010000°', time: '2024-04-03T08:14:00.000+02:00' },
      { point: '10.0020000°, -20.0020000°', time: '2024-04-03T08:20:00.000+02:00' },
      { point: 'nowhere', time: '2024-04-03T08:21:00.000+02:00' },
    ] },
    { startTime: '2024-04-03T08:30:00.000+02:00', endTime: '2024-04-03T09:45:00.000+02:00', visit: { hierarchyLevel: 0, topCandidate: { placeId: 'a', semanticType: 'INFERRED_HOME', placeLocation: { latLng: '10.0°, 20.0°' } } } },
    { startTime: '2024-04-03T08:40:00.000+02:00', endTime: '2024-04-03T08:50:00.000+02:00', visit: { hierarchyLevel: 1, topCandidate: { placeId: 'b', placeLocation: { latLng: '10.0°, 20.0°' } } } },
    { startTime: '2024-04-03T11:00:00.000+02:00', endTime: '2024-04-03T12:00:00.000+02:00', visit: { topCandidate: { placeId: 'office', semanticType: 'UNKNOWN', placeLocation: { latLng: '11°, 21°' } } } },
    { startTime: '2024-04-03T13:00:00.000+02:00', endTime: '2024-04-03T14:00:00.000+02:00', visit: { topCandidate: { semanticType: 'SEARCHED_ADDRESS', placeLocation: { latLng: '95°, 21°' } } } },
    { startTime: '2024-04-03T08:10:00.000+02:00', endTime: '2024-04-03T08:25:00.000+02:00', activity: { start: { latLng: '50°, 50°' }, end: { latLng: '51°, 51°' } } },
    { startTime: '2024-04-03T15:00:00.000+02:00', endTime: '2024-04-03T15:20:00.000+02:00', activity: { start: { latLng: '12°, 22°' }, end: { latLng: '12.1°, 22.1°' } } },
    { startTime: '2024-04-01T00:00:00.000+02:00', endTime: '2024-04-05T00:00:00.000+02:00', timelineMemory: { trip: {} } },
  ],
  rawSignals: [{ position: { LatLng: '1°, 1°', timestamp: '2024-04-03T08:14:30.000+02:00' } }, { wifiScan: {} }],
  userLocationProfile: { frequentPlaces: [{ placeId: 'office', placeLocation: '11°, 21°', label: 'WORK' }] },
};

test('Android Timeline.json: visits, home and work, ordered path, and endpoints only where no path exists', () => {
  const d = parseGoogleTimeline(android);
  assert.equal(d.detectedFormat, 'google-timeline');
  assert.deepEqual(d.visits!.map(v => [v.arrivedAt, v.durationMinutes, v.locationName]), [['2024-04-03T06:30:00.000Z', 75, 'Home'], ['2024-04-03T09:00:00.000Z', 60, 'Work']]);
  assert.deepEqual(d.points!.map(p => [p.timestamp.slice(11, 19), p.latitude, p.longitude]), [
    ['06:14:00', 10, 20], ['06:14:01', 10.001, 20.001], ['06:20:00', 10.002, -20.002], ['13:00:00', 12, 22], ['13:20:00', 12.1, 22.1],
  ]);
  assert.equal(trackSegments(d.points!).length, 2, 'points sharing a minute stay on one line');
});

test('raw signals are used only when there is no other route', () => {
  const d = parseGoogleTimeline({ rawSignals: [{ position: { LatLng: '1.5°, 2.5°', timestamp: '2024-04-03T08:14:30Z', accuracyMeters: 13, altitudeMeters: 90.7, speedMetersPerSecond: 0.5 } }, { activityRecord: {} }] });
  assert.equal(d.visits, null);
  assert.deepEqual(d.points!.map(p => [p.latitude, p.horizontalAccuracy, p.altitude, p.speed]), [[1.5, 13, 90.7, 0.5]]);
});

test('iPhone location-history.json: geo coordinates and minute offsets', () => {
  const d = parseGoogleTimeline([
    { startTime: '2024-04-03T08:00:00.000-07:00', endTime: '2024-04-03T09:00:00.000-07:00', visit: { hierarchyLevel: '0', topCandidate: { placeID: 'x', semanticType: 'Inferred Work', placeLocation: 'geo:10.5,-20.5' } } },
    { startTime: '2024-04-03T16:00:00.000Z', endTime: '2024-04-03T18:00:00.000Z', timelinePath: [{ point: 'geo:10.5,-20.5', durationMinutesOffsetFromStartTime: '0' }, { point: 'geo:10.6,-20.6', durationMinutesOffsetFromStartTime: '12' }, { point: 'geo:10.7,-20.7' }] },
    { startTime: '2024-04-03T19:00:00.000Z', endTime: '2024-04-03T19:10:00.000Z', activity: { start: 'geo:11,21', end: 'geo:11.1,21.1' } },
  ]);
  assert.deepEqual(d.visits!.map(v => [v.latitude, v.longitude, v.arrivedAt, v.locationName]), [[10.5, -20.5, '2024-04-03T15:00:00.000Z', 'Work']]);
  assert.deepEqual(d.points!.map(p => p.timestamp.slice(11, 16)), ['16:00', '16:12', '19:00', '19:10']);
});

test('Takeout months: names, addresses, fallback position, both time styles and wrapped integers', () => {
  const d = parseGoogleTimeline({ timelineObjects: [
    { placeVisit: { location: { latitudeE7: 100000000, longitudeE7: 4094967296, name: 'Invented Cafe', address: '1 Example St\nTown' }, duration: { startTimestamp: '2020-01-01T10:00:00Z', endTimestamp: '2020-01-01T11:00:00Z' } } },
    { placeVisit: { location: { name: 'No position' }, otherCandidateLocations: [{ latitudeE7: 110000000, longitudeE7: 210000000 }], duration: { startTimestampMs: '1577880000000', endTimestampMs: '1577883600000' } } },
    { activitySegment: { startLocation: { latitudeE7: 100000000, longitudeE7: 200000000 }, endLocation: { latitudeE7: 101000000, longitudeE7: 201000000 }, duration: { startTimestamp: '2020-01-01T11:00:00Z', endTimestamp: '2020-01-01T11:20:00Z' },
      waypointPath: { waypoints: [{ latE7: 1, lngE7: 1 }] }, simplifiedRawPath: { points: [{ latE7: 100500000, lngE7: 200500000, timestampMs: '1577877000000' }] } } },
  ] });
  assert.deepEqual(d.visits!.map(v => [v.longitude, v.locationName, v.address, v.arrivedAt]), [[-20, 'Invented Cafe', '1 Example St, Town', '2020-01-01T10:00:00.000Z'], [21, 'No position', null, '2020-01-01T12:00:00.000Z']]);
  assert.deepEqual(d.points!.map(p => [p.latitude, p.timestamp.slice(11, 16)]), [[10, '11:00'], [10.05, '11:10'], [10.1, '11:20']]);
});

test('detection leaves other formats alone and explains Records.json', async () => {
  for (const other of [[], {}, null, [{ _type: 'location', lat: 1, lon: 1, tst: 1 }], { locations: [{ type: 'Feature', geometry: { type: 'Point' } }] }, { visits: [] }, { type: 'FeatureCollection', features: [] }]) assert.equal(googleTimelineKind(other), null);
  const app = (data: unknown) => ({ vault: { adapter: { stat: async () => ({ type: 'file' }), read: async () => JSON.stringify(data) } } }) as unknown as App;
  await assert.rejects(loadExports(app({ locations: [{ latitudeE7: 1, longitudeE7: 1, timestamp: '2020-01-01T00:00:00Z' }] }), ['Records.json']), /raw sensor log.*Semantic Location History/);
  // The same visits exported again from another timezone are still one visit each.
  const files: Record<string, unknown> = { 'a.json': android, 'b.json': JSON.parse(JSON.stringify(android).replace(/T(\d\d)(:\d\d:00\.000)\+02:00/g, (_, h: string, rest: string) => `T${String(Number(h) - 1).padStart(2, '0')}${rest}+01:00`).replace(/T-1/g, 'T00')) };
  const both = await loadExports({ vault: { adapter: { stat: async () => ({ type: 'file' }), read: async (p: string) => JSON.stringify(files[p]) } } } as unknown as App, ['a.json', 'b.json']);
  assert.equal(both.visits!.length, 2); assert.equal(both.points!.length, 5); assert.equal(both.detectedFormat, 'google-timeline');
});

test('years of visits share one marker per place, with an escaped summary', () => {
  const visits = Array.from({ length: 1501 }, (_, i) => ({ latitude: i % 3 ? 10.00001 * (i % 3) : 30, longitude: 20, arrivedAt: new Date(2015, 0, 1 + i, 12).toISOString(), departedAt: null, durationMinutes: 60, locationName: i % 3 ? null : '<b>Cafe' }));
  markers.length = 0;
  const { bounds } = renderPlaceMarkers({} as never, placeTimes(groupPlaces(visits)), { color: '#000', off: '#888', halo: '#fff', numbered: false, by: 'visits', rest: false });
  assert.equal(markers.length, 3); assert.equal(bounds.length, 3);
  const cafe = markers.find(m => (m.coordinate as number[])[0] === 30)!;
  assert.match(cafe.popup!, /&lt;b&gt;Cafe/); assert.match(cafe.popup!, /501 visits · 2015-01-01 → 2019-02-09/); assert.match(cafe.popup!, /Total: 501 h/);
});

test('distance over many days adds up every track', () => {
  const points = Array.from({ length: 4000 }, (_, i) => ({ latitude: 10 + (i % 2) * 0.01, longitude: 20, timestamp: new Date(Date.UTC(2015, 0, 1 + (i >> 1), 12, (i % 2) * 10)).toISOString() }));
  assert.ok(Math.abs(computeStats({ visits: null, points }).totalDistanceKm - 2000 * 1.112) < 2);
});

(globalThis as { window?: unknown }).window ??= { setTimeout, clearTimeout, requestAnimationFrame: () => 0, cancelAnimationFrame() {} };
test('the Whereday line shows for Google exports, names the last day and stays hidden once dismissed', async () => {
  const stored: Record<string, unknown> = {};
  const app = { loadLocalStorage: (key: string) => stored[key] ?? null, saveLocalStorage: (key: string, value: unknown) => { stored[key] = value; }, vault: { adapter: { stat: async () => ({ type: 'file' }), read: async () => JSON.stringify({ ...android, semanticSegments: android.semanticSegments.filter(s => s.visit) }) } } } as unknown as App;
  const show = async (extra = {}) => {
    const parent = new Element('div');
    const child = new MapRenderChild(parent as unknown as HTMLElement, app, DEFAULT_SETTINGS, { source: 'Timeline.json', show_routes: false, ...extra }, {} as MarkdownPostProcessorContext);
    child.onload(); await new Promise<void>(resolve => setImmediate(resolve)); await new Promise<void>(resolve => setImmediate(resolve));
    return { parent, line: parent.all().find(el => el.cls.includes('wd-keep-going')) };
  };
  assert.equal((await show({ until: '2024-04-03' })).line, undefined, 'a filtered map does not know where the export ends');
  const { parent, line } = await show();
  assert.ok(line); assert.match(line.all().map(el => el.textContent).join(''), /Google Timeline ends .*2024.*Keep it going with Whereday/);
  line.all().find(el => el.tag === 'button')!.dispatch('click');
  assert.ok(!parent.all().includes(line)); assert.equal((await show()).line, undefined);
});
