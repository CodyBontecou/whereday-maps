---
plugin-id: iso-me-maps
version: 0.9.0
last-updated: 2026-12-24
---

# Security

## Network Activity

Whereday Maps (formerly iso.me Maps) does not upload vault content or location exports. The plugin's network activity is loading map tiles from the selected tile provider. With OpenStreetMap, it also reads two of the tiles already on screen again, normally from the browser cache, to tell a real map from OpenStreetMap's “Access blocked” picture.

Since 0.10.2, new installs default to **OpenStreetMap**, so opening a map requests tiles for the area it shows. From 0.8.0 to 0.10.1 the default was **None (local overlays only)**. Existing saved provider choices/URLs are preserved, including None; updating does not turn tiles on. The **Create sample note** command writes a map of invented places whose block asks for OpenStreetMap streets; **Insert Route Card** does the same for your own exports. With Tile provider set to **None (local overlays only)** or `tile_provider: none`, the plugin does not create a tile layer or request map tiles for that map. Existing saved URLs and a block's `tile_url` cannot override None; an explicit online `tile_provider` can. Selecting None does not erase previously saved tile URLs/credentials and does not affect already-rendered maps until they are reloaded. A data file opened from the file explorer uses the saved provider and is never written to. This is not a network-disable switch for Obsidian, other plugins, sync services, or links the user opens.

| Host | Purpose | Data Sent | Direction |
| --- | --- | --- | --- |
| `*.basemaps.cartocdn.com` | Optional CartoDB Voyager/Positron/Dark Matter map tiles | Tile coordinates in the URL, IP address, user agent/referrer headers set by the runtime; no vault file contents | outbound/inbound |
| `*.tile.opentopomap.org` | Optional OpenTopoMap map tiles | Tile coordinates in the URL, IP address, user agent/referrer headers set by the runtime; no vault file contents | outbound/inbound |
| `server.arcgisonline.com` | Optional Esri World Imagery map tiles | Tile coordinates in the URL, IP address, user agent/referrer headers set by the runtime; no vault file contents | outbound/inbound |
| `tile.openstreetmap.org` | OpenStreetMap map tiles (default) | Tile coordinates in the URL, IP address, user agent/referrer headers set by the runtime; no vault file contents | outbound/inbound |
| User-configured custom tile host | Optional custom map tiles if the user chooses the Custom tile provider | Tile coordinates in the URL, IP address, user agent/referrer headers set by the runtime; no vault file contents | outbound/inbound |

Map attribution from settings or a note is reduced to text and `http(s)` links before display, so it cannot run code.

## Data Collection

| Data Type | Scope | Purpose |
| --- | --- | --- |
| Location export files (`.json`, `.geojson`, `.csv`, `.md`, `.markdown`, `.gpx`) | Files explicitly referenced by a `whereday` or legacy `iso-me` code block through `source` / `sources` | Parse visits, GPS points, outing summaries/endpoints, routes, and stats for rendering in the current note |
| Vault file paths | Only the configured exports folder, explicit source folders, or glob/date-keyword search roots; bounded by the plugin's folder-depth settings | Resolve folders, globs, and date keywords to matching location export files |
| Journal state and managed note baselines | This vault’s plugin journal-state.json and backup | Persist reviewed assignments, local annotations and protected generated sections; may contain private location text |
| Generated notes | User-selected visible vault folders, only through labeled actions | Write daily journals, place passports, trip editions and saved queries while preserving prose outside managed sections |
| Sample note and data | A new `Whereday sample` folder, only when you run **Create sample note** | Show the plugin working with invented places; existing files are never overwritten |
| “Hide” choice for the Google Timeline line | This device's local storage for the vault | Keep the line hidden |
| Plugin settings | This plugin's local settings data only | Remember tile provider, display defaults, and export-folder naming preferences |

## Third-Party Services

| Service | Purpose | Data Shared |
| --- | --- | --- |
| CartoDB basemaps | Optional map tile rendering | Tile coordinates and standard request metadata only |
| OpenTopoMap | Optional map tile rendering | Tile coordinates and standard request metadata only |
| Esri World Imagery | Optional satellite tile rendering | Tile coordinates and standard request metadata only |
| OpenStreetMap tile servers | Default map tile rendering | Tile coordinates and standard request metadata only |
| Custom tile provider | Optional user-specified map tile rendering | Determined by the user's configured tile URL; the plugin does not append vault contents |

## Permissions

- Uses standard Obsidian vault APIs to read selected exports and, through labeled journal actions, create/update generated Markdown notes and local journal state.
- Uses Obsidian frontmatter processing for generated passport properties; user-added aliases are retained.
- Local review never writes corrections or confirmations back to the phone.
- Uses standard Obsidian vault adapter APIs to list files under configured export/search folders when resolving folders, globs, or date keywords.
- Does not use Node.js filesystem modules, shell commands, Electron bridge messaging, system copy/paste APIs, or dynamic-code execution APIs.

## Data Storage

| What | Where | Encrypted |
| --- | --- | --- |
| Tile provider, tile URL/attribution, export-folder options, display defaults, marker/route colors | Local Obsidian plugin settings (`data.json`) | No |


## Field Journal storage

Optional journal features store assignments, local review notes and exact generated-section baselines in `journal-state.json` with a previous-state `.bak` in the plugin folder under the vault's configured Obsidian config directory. These files can contain private location information; generated journals, passports and saved queries can contain coordinates, source paths, times and names. They are not encrypted by this plugin and may be copied by the user's vault synchronization/backup tools. No additional network service, remote font, geocoder or language model is used.

Location-free trip editions omit generated location names/links, coordinates, notes, source paths and live maps, but retain the user-supplied title, dates, times, durations and confirmation labels. Review the entire note before sharing. No publication occurs automatically.
