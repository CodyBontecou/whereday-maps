# Google Timeline in Obsidian

Whereday Maps reads Google Timeline exports directly. There is nothing to convert, and the file stays in your vault.

## 1. Export from your phone

Google keeps Timeline on your phone, so the export starts there. Menu names can change between versions.

- **Android:** open the phone's **Settings → Location → Location services → Timeline → Export Timeline data**.
- **iPhone:** open **Google Maps → your picture → Settings → Personal content → Export Timeline data**.

You get one JSON file, usually `Timeline.json` or `location-history.json`.

**Older Takeout download?** Use the monthly files in `Semantic Location History`, such as `2023_MARCH.json`. They often include place names. `Records.json` is a raw sensor log and isn't read.

## 2. Put the file in your vault

Any folder works. If you set an **Exports folder** in the plugin's settings, a bare filename such as `Timeline.json` is looked up there. A long history can be tens of megabytes: check your sync service's file size limit, and open it on a computer first.

## 3. Add a map

````markdown
```whereday
source: Timeline.json
tile_provider: osm
```
````

`tile_provider: osm` loads streets from OpenStreetMap. Leave it out to use the map style in your settings.

A long history gets a button per year and shows places only. Add `show_routes: true` to draw every route too.

One trip:

````markdown
```whereday
source: Timeline.json
from: 2024-06-01
until: 2024-06-14
```
````

The day of a daily note, when the note is named like `2024-06-03`:

````markdown
```whereday
source: Timeline.json
view: day-dial
```
````

All your monthly Takeout files:

````markdown
```whereday
source: Takeout/**/*.json
```
````

The [Field Journal](field-journal.md) works too, and lets you name places yourself.

## What Google leaves out

- **Place names.** Phone exports name only Home and Work. Everything else is a position and a time.
- **Time zones.** Times are shown in your computer's time zone, as with every other export.
- **Some routes.** Where Google saved only the start and end of a journey, the map shows those two points and joins them if they are at most 30 minutes apart.

## How fields are read

| Google | Whereday Maps |
|---|---|
| `visit` / `placeVisit` | A visit with arrival, departure and duration. Places nested inside another visit are skipped. |
| `timelinePath`, `simplifiedRawPath` | Route points. Points saved for the same minute are placed a second apart to keep their order. |
| `activity` / `activitySegment` | Start and end points. In phone exports, only where there is no path. |
| `rawSignals` positions | Route points, only when the file has no paths or activities |
| `waypointPath` | Not read: it has no times and can be a guess at the road taken |
| Travel modes, probabilities, Wi-Fi scans | Not read |

If you also export from Whereday, avoid loading both for the same dates: the two apps record the same stay differently, so it would appear twice.
