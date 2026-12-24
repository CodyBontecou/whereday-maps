// Builds a vault with invented Google Timeline exports and this build of the plugin, for .argent/e2e/google-timeline.yaml.
// Usage: npm run build && node scripts/qa-vault.mjs <empty folder>
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir || (existsSync(dir) && readdirSync(dir).length)) throw new Error('Pass a new or empty folder.');
const plugin = join(dir, '.obsidian/plugins/iso-me-maps');
mkdirSync(plugin, { recursive: true });
for (const file of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(file, join(plugin, file));
writeFileSync(join(dir, '.obsidian/community-plugins.json'), '["iso-me-maps"]');
writeFileSync(join(dir, '.obsidian/app.json'), '{"defaultViewMode":"preview"}');
writeFileSync(join(dir, '.obsidian/appearance.json'), '{"theme":"moonstone"}');

let seed = 7;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const pick = list => list[Math.floor(random() ** 1.7 * list.length)];
// Public places. "Home" and "Work" are a park and a museum garden.
const home = [37.7694, -122.4332], work = [37.785, -122.4025];
const city = [[37.7596, -122.4269], [37.7793, -122.4157], [37.7955, -122.3937], [37.7694, -122.4662], [37.8024, -122.4058], [37.7763, -122.4346], [37.7544, -122.4477], [37.8080, -122.4177], [37.7484, -122.4156], [37.7879, -122.4075], [37.8029, -122.4484], [37.7859, -122.4364], [37.7609, -122.4350], [37.7786, -122.3893], [37.7699, -122.4469], [37.7430, -122.4270], [37.7835, -122.4670], [37.7594, -122.5107], [37.7785, -122.5139], [37.8060, -122.4750]];
const bay = [[37.8716, -122.2727], [37.8044, -122.2712], [37.4419, -122.143], [37.8591, -122.4853]];
const newYork = [[40.7527, -73.9772], [40.7812, -73.9665], [40.7614, -73.9776], [40.748, -74.0048], [40.7003, -73.9967], [40.7308, -73.9973], [40.6602, -73.969], [40.7580, -73.9855]];
const around = (lat, lon) => Array.from({ length: 6 }, () => [lat + (random() - .5) * .03, lon + (random() - .5) * .04]);
const trips = { '2016-6': around(34.0522, -118.2437), '2017-9': around(45.5152, -122.6784), '2018-3': newYork, '2018-8': around(47.6062, -122.3321), '2019-5': around(39.7392, -104.9903), '2021-7': around(36.1699, -115.1398), '2022-4': around(41.8781, -87.68), '2023-10': around(30.2672, -97.7431), '2024-2': around(32.7357, -117.1511) };

const days = [];
for (let n = 0; n < 3280; n++) {
	const start = new Date(2016, 0, 1 + n), trip = start.getDate() >= 8 && start.getDate() <= 13 ? trips[`${start.getFullYear()}-${start.getMonth() + 1}`] : null;
	const base = trip ? trip[0] : home, weekday = start.getDay() % 6 !== 0;
	const stops = [base, ...(trip ? [pick(trip.slice(1)), pick(trip.slice(1)), pick(trip.slice(1))] : weekday ? [pick(city), work] : [random() < .15 ? pick(bay) : pick(city)]), ...(random() < .6 ? [pick(trip ?? city)] : []), base];
	const segments = []; let at = start.getTime(), previous = null;
	stops.forEach((place, i) => {
		if (previous && previous !== place) {
			const minutes = 18 + Math.floor(random() * 11), steps = 9, path = [];
			for (let k = 0; k <= steps; k++) path.push([previous[0] + (place[0] - previous[0]) * Math.min(1, (k + k % 2) / steps), previous[1] + (place[1] - previous[1]) * k / steps, Math.round(minutes * k / steps)]);
			segments.push({ path, at }); at += minutes * 6e4;
		}
		const until = i === stops.length - 1 ? start.getTime() + 23.8 * 36e5 : at + (i === 0 ? 450 : place === work ? 380 : 40 + random() * 70) * 6e4;
		segments.push({ place, at, until, type: place === home ? 'HOME' : place === work ? 'WORK' : null });
		at = until; previous = place;
	});
	days.push({ start, segments });
}
const iso = ms => new Date(ms).toISOString();
const android = days.flatMap(d => d.segments).map(s => s.path
	? { startTime: iso(s.at), endTime: iso(s.at + 72e5), timelinePath: s.path.map(([a, b, m]) => ({ point: `${a.toFixed(7)}°, ${b.toFixed(7)}°`, time: iso(s.at + m * 6e4) })) }
	: { startTime: iso(s.at), endTime: iso(s.until), visit: { hierarchyLevel: 0, probability: 0.8, topCandidate: { placeId: 'invented', semanticType: s.type ? `INFERRED_${s.type}` : 'UNKNOWN', placeLocation: { latLng: `${s.place[0].toFixed(7)}°, ${s.place[1].toFixed(7)}°` } } } });
const month = days.filter(d => d.start.getFullYear() === 2023 && d.start.getMonth() === 2).flatMap(d => d.segments);
const iphone = month.map(s => s.path
	? { startTime: iso(s.at), endTime: iso(s.at + 72e5), timelinePath: s.path.map(([a, b, m]) => ({ point: `geo:${a.toFixed(6)},${b.toFixed(6)}`, durationMinutesOffsetFromStartTime: String(m) })) }
	: { startTime: iso(s.at), endTime: iso(s.until), visit: { hierarchyLevel: '0', probability: '0.8', topCandidate: { placeID: 'invented', semanticType: s.type ? `Inferred ${s.type === 'HOME' ? 'Home' : 'Work'}` : 'Unknown', placeLocation: `geo:${s.place[0].toFixed(6)},${s.place[1].toFixed(6)}` } } });
const e7 = n => Math.round(n * 1e7);
const takeout = { timelineObjects: month.map(s => s.path
	? { activitySegment: { startLocation: { latitudeE7: e7(s.path[0][0]), longitudeE7: e7(s.path[0][1]) }, endLocation: { latitudeE7: e7(s.path[9][0]), longitudeE7: e7(s.path[9][1]) }, duration: { startTimestamp: iso(s.at), endTimestamp: iso(s.at + s.path[9][2] * 6e4) }, simplifiedRawPath: { points: s.path.slice(1, 9).map(([a, b, m]) => ({ latE7: e7(a), lngE7: e7(b), timestamp: iso(s.at + m * 6e4) })) } } }
	: { placeVisit: { location: { latitudeE7: e7(s.place[0]), longitudeE7: e7(s.place[1]), name: s.type ? undefined : 'Invented Cafe', semanticType: s.type ? `TYPE_${s.type}` : undefined }, duration: { startTimestamp: iso(s.at), endTimestamp: iso(s.until) } } }) };

const save = (path, value) => writeFileSync(join(dir, path), typeof value === 'string' ? value : JSON.stringify(value));
for (const folder of ['Google', 'Google/Semantic Location History']) mkdirSync(join(dir, folder));
save('Google/Timeline.json', { semanticSegments: android, rawSignals: [], userLocationProfile: { frequentPlaces: [] } });
save('Google/location-history.json', iphone);
save('Google/Semantic Location History/2023_MARCH.json', takeout);
save('Google/Records.json', { locations: [{ latitudeE7: 377694000, longitudeE7: -1224332000, timestamp: '2020-01-01T00:00:00Z' }] });
mkdirSync(join(dir, 'Data'));
save('Data/settings.json', { colour: 'teal', size: 12 });
save('Data/walk.gpx', `<gpx version="1.1"><trk><trkseg>${[0, 1, 2, 3].map(i => `<trkpt lat="${37.76 + i / 500}" lon="${-122.43 + i / 500}"><time>2026-05-04T10:0${i}:00Z</time></trkpt>`).join('')}</trkseg></trk></gpx>`);
const note = (name, ...lines) => save(`${name}.md`, ['```whereday', ...lines, '```', ''].join('\n'));
note('01 Nine years', 'source: Google/Timeline.json', 'show_stats: true', 'tile_provider: osm', 'height: 460');
note('02 My city', 'source: Google/Timeline.json', 'center: [37.778, -122.445]', 'zoom: 13', 'auto_fit: false', 'tile_provider: osm', 'height: 520');
note('03 A week in New York', 'source: Google/Timeline.json', 'from: 2018-03-08', 'until: 2018-03-13', 'show_stats: true', 'tile_provider: osm', 'height: 460');
note('04 iPhone export', 'source: Google/location-history.json', 'show_stats: true', 'tile_provider: osm');
note('05 Takeout month', 'source: Google/Semantic*/*.json', 'show_stats: true', 'tile_provider: osm');
note('06 Records', 'source: Google/Records.json');
note('07 Journal', 'source: Google/Timeline.json', 'journal: true', 'date: 2018-03-10', 'tile_provider: osm');
note('08 Field notes', 'source: Google/Timeline.json', 'style: field-notes', 'from: 2018-03-08', 'until: 2018-03-13', 'tile_provider: osm', 'height: 460');
note('09 Strip', 'source: Google/Timeline.json', 'view: stay-strip', 'date: 2018-03-10');
note('10 Route', 'source: Google/Timeline.json', 'view: route-card', 'date: 2018-03-10', 'tile_provider: osm', 'height: 360');
note('11 Returns', 'source: Google/Timeline.json', 'view: return-calendar', 'date: 2018-03-10');
note('12 Rhythm', 'source: Google/Timeline.json', 'view: weekly-rhythm');
note('13 Field dial', 'source: Google/Timeline.json', 'view: day-dial', 'date: 2018-03-10', 'style: field-notes');
note('14 Days and times', 'source: Google/Timeline.json', 'from: 2018-03-08', 'until: 2018-03-13', 'interactive: true', 'streets: color', 'tile_provider: osm');
note('2018-03-10', 'source: Google/Timeline.json', 'view: day-dial');
console.log(`${dir}: ${days.length} days, ${android.length} segments`);
