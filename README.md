# Whereday Maps for Obsidian

See where you've been, inside your notes. Whereday Maps turns location exports in your vault into maps, routes, day timelines and a private field journal.

![A day of visits and routes on a street map, inside an Obsidian note](docs/images/map.jpg)

Everything is read from files already in your vault. The only network requests are for map tiles, which come from OpenStreetMap unless you choose another provider or turn them off.

## Quick start

1. In Obsidian, open **Settings → Community plugins → Browse**, search for **Whereday Maps**, then install and enable it.
2. Export your data from [Whereday](https://whereday.com), or [another supported app](#supported-files), into your vault. A JSON export with both visits and points shows the most.
3. Add this to any note, with the path to your file or folder:

````markdown
```whereday
source: exports
```
````

Streets come from OpenStreetMap. To change or turn them off, use **Tile provider** in **Settings → Whereday Maps**. If you installed the plugin before 0.10.2 and see dots without streets, choose **OpenStreetMap** there.

No export yet? Run **Create sample note** from the command palette. It adds a `Whereday sample` folder with a note of maps and figures, made from invented visits in San Francisco. Its map loads streets from OpenStreetMap.

### Coming from Google Timeline?

Export Timeline from your phone, put the `Timeline.json` or `location-history.json` file in your vault and point `source` at it. Years of visits show up on one map, with a button per year. [How to export it, and what Google leaves out](docs/google-timeline.md)

## What you can add to a note

### Maps

Places sized by how long you stayed, routes from GPS points, outings, and optional stats, filters, playback and heatmap. A map of several days has a button per day; choose one to see where it went. The streets are soft grey and the markers use your theme's accent color, in light and dark. Prefer paper? Add `style: field-notes`.

![The same week as field notes: numbered places and the time spent at each](docs/images/field-notes.jpg)

 Point `source` at one file, a folder, or a date such as `yesterday` or `last 7 days`. In a daily note, `note-date` follows the note's own date.

### Small figures

One compact figure per block. Run **Insert Stay Strip**, **Day Dial**, **Route Card**, **Return Calendar** or **Weekly Rhythm** from the command palette. [Options and examples](docs/visualizations.md)

### Field Journal

A daily page with your stops, plus place pages, trip chapters and searches you can save as notes. Run **Insert Field Journal** to start. It writes notes only when you press a button. [Journal guide](docs/field-journal.md)

![A Field Journal day with a dial of stops and a timeline](docs/images/journal.png)

## Supported files

| Source | Formats |
| --- | --- |
| Whereday (formerly iso.me) | JSON, CSV, Markdown, GeoJSON, GPX |
| Google Timeline | JSON from the phone app, or older Takeout files |
| OwnTracks | JSON |
| Overland | JSON |
| Other apps | GPX |

Turn on coordinates when exporting visits; visits without them can't be mapped. KML, backup ZIPs and outing Markdown aren't supported yet. If a folder also contains other notes or unfinished files, the map skips them and says which.

### See these files in Obsidian

Obsidian normally hides files it can't open. With this plugin on, JSON, GeoJSON, GPX and CSV files appear in the file explorer. Click a location export to see it as a map; other files open as read-only text. To hide them again, turn off **Show data files** in the plugin's settings and restart Obsidian.

## More

- [Reference](docs/reference.md): every block option, setting, format, recipe and troubleshooting step
- [More block examples](examples/usage-examples.md)
- [Privacy and security](SECURITY.md)

Your export files stay in your vault. The tile provider, OpenStreetMap by default, sees which map areas you view. To load no tiles, set **Tile provider** to **None**, or add `tile_provider: none` to one map.

Requires Obsidian 1.12 or newer. The plugin was called iso.me Maps until 2026: its plugin ID is still `iso-me-maps`, and old `iso-me` blocks keep working.

## Install by hand

1. Download these files from the latest release:
   - `manifest.json`
   - `main.js`
   - `styles.css`
2. In your vault, create this folder:

   ```text
   .obsidian/plugins/iso-me-maps/
   ```

3. Copy the three files into that folder.
4. Restart Obsidian or run **Reload app without saving** from the command palette.
5. Open **Settings → Community plugins** and enable **Whereday Maps**.

## Development

```bash
npm install
npm run lint         # the rules Obsidian runs on each release
npm test             # synthetic regression tests
npm run dev          # esbuild watch mode
npm run build        # type-check and bundle for production
ln -s "$PWD" "<test-vault>/.obsidian/plugins/iso-me-maps"
```

Reload Obsidian and enable **Whereday Maps** in the test vault.

## Support

Whereday Maps is open source. If it's useful to you, you can support it through [GitHub Sponsors](https://github.com/sponsors/CodyBontecou) or [Ko-fi](https://ko-fi.com/codybontecou).

## License

MIT
