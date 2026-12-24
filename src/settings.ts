import { App, PluginSettingTab, requireApiVersion, Setting } from "obsidian";
import type { SettingDefinitionControl, SettingDefinitionGroup } from "obsidian";
import {
	DEFAULT_CUSTOM_EXPORT_FOLDER_PATH_TEMPLATE,
	EXPORT_FOLDER_PATH_TEMPLATE_VARIABLES,
	ExportFolderGranularity,
	isExportFolderGranularity,
	normalizeExportFolderPathTemplate,
	normalizeVaultFolder,
} from "./export-layout";
import { MapStyle, StreetStyle } from "./look";
import type IsoMeMapsPlugin from "./main";

export type TileProviderId =
	| "carto-voyager"
	| "carto-positron"
	| "carto-dark-matter"
	| "opentopomap"
	| "esri-world-imagery"
	| "osm"
	| "none"
	| "custom";

export interface TileProviderPreset {
	id: TileProviderId;
	label: string;
	url: string;
	attribution: string;
	note?: string;
}

const OSM_ATTR =
	'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const CARTO_ATTR = `${OSM_ATTR} &copy; <a href="https://carto.com/attributions">CARTO</a>`;

const CARTO_NOTE =
	"CARTO now shows \"API KEY REQUIRED\" on maps without a key. To use your key, choose Custom and enter CARTO's tile URL with it.";

export const TILE_PROVIDERS: TileProviderPreset[] = [
	{
		id: "carto-voyager",
		label: "CartoDB Voyager (needs an API key)",
		url: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png",
		attribution: CARTO_ATTR,
		note: CARTO_NOTE,
	},
	{
		id: "carto-positron",
		label: "CartoDB Positron (light, needs an API key)",
		url: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png",
		attribution: CARTO_ATTR,
		note: CARTO_NOTE,
	},
	{
		id: "carto-dark-matter",
		label: "CartoDB Dark Matter (dark, needs an API key)",
		url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
		attribution: CARTO_ATTR,
		note: CARTO_NOTE,
	},
	{
		id: "opentopomap",
		label: "OpenTopoMap (topographic)",
		url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
		attribution: `${OSM_ATTR}, <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)`,
	},
	{
		id: "esri-world-imagery",
		label: "Esri World Imagery (satellite)",
		url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
		attribution:
			"Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
	},
	{
		id: "osm",
		label: "OpenStreetMap",
		url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
		attribution: OSM_ATTR,
		note: "Street map from OpenStreetMap's volunteer-run servers, which have usage limits.",
	},
	{
		id: "none",
		label: "None (local overlays only, default)",
		url: "",
		attribution: "",
		note: "Draw visits and routes on a neutral background without requesting map tiles. An explicit per-map provider can turn tiles back on.",
	},
	{
		id: "custom",
		label: "Custom (enter URL and attribution below)",
		url: "",
		attribution: "",
	},
];

export interface IsoMeSettings {
	tileProvider: TileProviderId;
	tileUrl: string;
	tileAttribution: string;
	exportsFolder: string;
	exportFilenamePattern: string;
	exportDateFormat: string;
	exportFolderGranularity: ExportFolderGranularity;
	exportFolderCustomPathTemplate: string;
	defaultHeight: number;
	defaultCenter: [number, number];
	defaultZoom: number;
	mapStyle: MapStyle;
	streets: StreetStyle;
	/** Empty follows the vault's accent color. */
	markerColor: string;
	routeColor: string;
	outlierColor: string;
	showDataFiles: boolean;
	showVisitsByDefault: boolean;
	showRoutesByDefault: boolean;
	showOutliersByDefault: boolean;
	/** Set once the keyless CARTO presets have been switched to OpenStreetMap. */
	cartoMigrated: boolean;
	/** Set once the old default teal and blue, which every vault saved, have been cleared. */
	accentMigrated: boolean;
}

/** Defaults up to 0.9. They were saved with every other setting, so on their own they aren't a choice. */
export const OLD_MARKER_COLOR = "#2dd4bf";
export const OLD_ROUTE_COLOR = "#2563eb";

// Keep the legacy URL recognizable without silently changing saved providers.
// New installs start without external tile requests; provider access policies
// can change independently of the plugin (Carto may require an API key).
export const LEGACY_OSM_TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

const DEFAULT_PROVIDER = TILE_PROVIDERS.find((provider) => provider.id === "none")!;

export const DEFAULT_SETTINGS: IsoMeSettings = {
	tileProvider: DEFAULT_PROVIDER.id,
	tileUrl: DEFAULT_PROVIDER.url,
	tileAttribution: DEFAULT_PROVIDER.attribution,
	exportsFolder: "",
	exportFilenamePattern: "*{date}*",
	exportDateFormat: "YYYY-MM-DD",
	exportFolderGranularity: "flat",
	exportFolderCustomPathTemplate: DEFAULT_CUSTOM_EXPORT_FOLDER_PATH_TEMPLATE,
	defaultHeight: 400,
	defaultCenter: [0, 0],
	defaultZoom: 11,
	mapStyle: "default",
	streets: "quiet",
	markerColor: "",
	routeColor: "",
	outlierColor: "#f59e0b",
	showDataFiles: true,
	showVisitsByDefault: true,
	showRoutesByDefault: true,
	showOutliersByDefault: false,
	cartoMigrated: false,
	accentMigrated: false,
};

const EXPORT_FOLDER_GRANULARITY_OPTIONS: Record<ExportFolderGranularity, string> = {
	flat: "Flat (exports/file.json)",
	year: "Year folders (exports/YYYY/file.json)",
	month: "Month folders (exports/YYYY/MM/file.json)",
	week: "Week folders (exports/YYYY/W23/file.json)",
	day: "Day folders (exports/YYYY/MM/DD/file.json)",
	custom: "Custom template",
};

type IsoMeSettingKey = Extract<keyof IsoMeSettings, string>;

export function findProviderByUrl(url: string): TileProviderPreset | undefined {
	return TILE_PROVIDERS.find((p) => p.id !== "custom" && p.id !== "none" && (p.url === url || (p.id === "osm" && url === LEGACY_OSM_TILE_URL)));
}

/** True for a saved CARTO preset without a key, which only draws "API KEY REQUIRED". */
export function isKeylessCarto(settings: Pick<IsoMeSettings, "tileProvider" | "tileUrl">): boolean {
	const isCarto = (id?: string) => id?.startsWith("carto-") ?? false;
	return isCarto(settings.tileProvider) && isCarto(findProviderByUrl(settings.tileUrl)?.id);
}

export function getProvider(id: TileProviderId): TileProviderPreset {
	return TILE_PROVIDERS.find((p) => p.id === id) ?? DEFAULT_PROVIDER;
}

export function isTileProviderId(value: unknown): value is TileProviderId {
	return typeof value === "string" && TILE_PROVIDERS.some((p) => p.id === value);
}

export interface TileLayerConfig {
	enabled: boolean;
	url: string;
	attribution: string;
}

export interface TileLayerOverrides {
	tile_provider?: string;
	tile_url?: string;
	tile_attribution?: string;
}

function nonEmptyTrimmed(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function resolveTileLayer(
	settings: Pick<IsoMeSettings, "tileUrl" | "tileAttribution"> & Partial<Pick<IsoMeSettings, "tileProvider">>,
	overrides: TileLayerOverrides = {},
): TileLayerConfig {
	let url = settings.tileUrl;
	let attribution = settings.tileAttribution;

	const overrideProvider = nonEmptyTrimmed(overrides.tile_provider)?.toLowerCase();
	const providerId = overrideProvider && isTileProviderId(overrideProvider)
		? overrideProvider : settings.tileProvider;
	// Privacy choice wins over stale saved URLs and per-block tile_url values.
	// Re-enable networking only with an explicit online tile_provider override.
	if (providerId === "none") return { enabled: false, url: "", attribution: "" };
	if (overrideProvider && isTileProviderId(overrideProvider)) {
		const provider = getProvider(overrideProvider);
		if (provider.id !== "custom") {
			url = provider.url;
			attribution = provider.attribution;
		}
	}

	const overrideUrl = nonEmptyTrimmed(overrides.tile_url);
	const hasOverrideAttribution = overrides.tile_attribution !== undefined;
	if (overrideUrl) {
		url = overrideUrl;
		const matchedProvider = findProviderByUrl(overrideUrl);
		attribution = hasOverrideAttribution
			? overrides.tile_attribution ?? ""
			: matchedProvider?.attribution ?? "";
	} else if (hasOverrideAttribution) {
		attribution = overrides.tile_attribution ?? "";
	}

	return { enabled: url.trim().length > 0, url, attribution };
}

function tileProviderOptions(): Record<string, string> {
	return TILE_PROVIDERS.reduce<Record<string, string>>((options, provider) => {
		options[provider.id] = provider.label;
		return options;
	}, {});
}

function stringValue(value: unknown): string {
	if (typeof value === "string") return value;
	return typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

function finiteNumber(value: unknown, fallback: number): number {
	const parsed = typeof value === "number" ? value : Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

type SettingsItem = SettingDefinitionControl<IsoMeSettingKey>;
type SettingsGroup = SettingDefinitionGroup<IsoMeSettingKey> & { items: SettingsItem[] };

export class IsoMeSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: IsoMeMapsPlugin) {
		super(app, plugin);
	}

	/** The one list of settings. Obsidian 1.13+ draws and searches it; display() draws it on older versions. */
	getSettingDefinitions(): SettingsGroup[] {
		const custom = () => this.plugin.settings.tileProvider === "custom";
		return [
			{
				type: "group",
				items: [
					{
						name: "Tile provider",
						desc: this.tileProviderDescription(),
						control: { type: "dropdown", key: "tileProvider", options: tileProviderOptions() },
					},
					{
						name: "Tile layer URL",
						desc: "Leaflet tile URL template (e.g. https://.../{z}/{x}/{y}.png).",
						visible: custom,
						control: { type: "text", key: "tileUrl", placeholder: DEFAULT_SETTINGS.tileUrl },
					},
					{
						name: "Tile attribution",
						desc: "HTML attribution string shown in the bottom-right of the map.",
						visible: custom,
						control: { type: "text", key: "tileAttribution" },
					},
				],
			},
			{
				type: "group",
				heading: "Exports",
				items: [
					{
						name: "Exports folder",
						desc: "Vault-relative root folder holding your Whereday exports (e.g. `exports`). Bare `source:` filenames in code blocks are looked up here, and date keywords like `today` / `yesterday` search this folder plus the nested structure below.",
						control: { type: "text", key: "exportsFolder", placeholder: "exports" },
					},
					{
						name: "Show data files",
						desc: "List JSON, GeoJSON, GPX and CSV files in the file explorer. Location exports open as a map, other files as read-only text. This covers the whole vault. File types another plugin opens stay with that plugin. Turning this off takes effect after you restart Obsidian.",
						control: { type: "toggle", key: "showDataFiles" },
					},
					{
						name: "Export folder structure",
						desc: "Opt in to nested export folders. Flat keeps existing behavior. Nested choices also keep flat files under the exports folder loadable for gradual migrations.",
						control: { type: "dropdown", key: "exportFolderGranularity", options: EXPORT_FOLDER_GRANULARITY_OPTIONS },
					},
					{
						name: "Custom folder path template",
						desc: `Used when Export folder structure is Custom. Use / for folders. Variables: ${EXPORT_FOLDER_PATH_TEMPLATE_VARIABLES.map((v) => `{${v}}`).join(", ")}. Whereday's DATED preset uses {year}/{year}-{month}.`,
						control: { type: "text", key: "exportFolderCustomPathTemplate", placeholder: DEFAULT_CUSTOM_EXPORT_FOLDER_PATH_TEMPLATE },
					},
					{
						name: "Export filename/path pattern",
						desc: "Glob template used to find an export by date. Supports Whereday filename tokens like `{date}`, `{year}`, `{month}`, `{day}`, `{type}`, and `{format}`; `{type}`, `{format}`, time, and unknown tokens become wildcards. You can include folders here (e.g. `{year}/{year}-{month}/Daily Track - {date}`) or use the folder structure setting above. Default `*{date}*` matches any export filename containing the date.",
						control: { type: "text", key: "exportFilenamePattern", placeholder: DEFAULT_SETTINGS.exportFilenamePattern },
					},
					{
						name: "Export date format",
						desc: "How dates are spelled in your export filenames. Tokens: `YYYY`, `MM`, `DD`. Default `YYYY-MM-DD` matches Whereday's built-in export naming.",
						control: { type: "text", key: "exportDateFormat", placeholder: DEFAULT_SETTINGS.exportDateFormat },
					},
				],
			},
			{
				type: "group",
				heading: "Map defaults",
				items: [
					{
						name: "Style",
						desc: "Default blends into your theme. Field notes is a paper card with numbered places. A block can choose with `style: default` or `style: field-notes`. Reload open notes to see the change.",
						control: { type: "dropdown", key: "mapStyle", options: { default: "Default", "field-notes": "Field notes" } },
					},
					{
						name: "Street colors",
						desc: "Quiet draws street maps in soft grey, and dark in a dark theme, so your places stand out. Satellite, topographic, dark and custom maps always keep their colors. Per block: `streets: quiet` or `streets: color`.",
						control: { type: "dropdown", key: "streets", options: { quiet: "Quiet grey", color: "Original colors" } },
					},
					{
						name: "Default map height",
						desc: "Pixel height for maps that don't specify `height:` in the block.",
						control: { type: "number", key: "defaultHeight", min: 1, step: 1 },
					},
					{ name: "Default zoom", control: { type: "number", key: "defaultZoom", step: 1 } },
					{
						name: "Route color",
						desc: "A CSS color such as #2563eb. Leave empty to use your theme's accent color. Field notes has its own colors.",
						control: { type: "text", key: "routeColor", placeholder: "Accent color" },
					},
					{
						name: "Visit marker color",
						desc: "Leave empty to use your theme's accent color.",
						control: { type: "text", key: "markerColor", placeholder: "Accent color" },
					},
					{
						name: "GPS glitch (outlier) color",
						desc: "Color for points Whereday has flagged as outliers when shown.",
						control: { type: "text", key: "outlierColor" },
					},
					{ name: "Show visit markers by default", control: { type: "toggle", key: "showVisitsByDefault" } },
					{ name: "Show routes by default", control: { type: "toggle", key: "showRoutesByDefault" } },
					{
						name: "Show GPS glitches (outliers) by default",
						desc: "Render points Whereday has flagged as outliers as small scatter dots. Outliers are always excluded from route polylines, route distance, and average speed.",
						control: { type: "toggle", key: "showOutliersByDefault" },
					},
				],
			},
		];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		await this.applySettingValue(key as IsoMeSettingKey, value);
		// The provider decides its own note and whether the custom URL fields show.
		if (key === "tileProvider") this.redraw();
	}

	private redraw(): void {
		if (requireApiVersion("1.13.0")) this.update();
		else this.drawAll();
	}

	/** Obsidian before 1.13 only. */
	display(): void {
		this.drawAll();
	}

	private drawAll(): void {
		this.containerEl.empty();
		for (const group of this.getSettingDefinitions()) {
			if (group.heading) new Setting(this.containerEl).setName(group.heading).setHeading().setClass("iso-me-section-header");
			for (const item of group.items) {
				if (typeof item.visible === "function" && !item.visible()) continue;
				this.drawSetting(item);
			}
		}
	}

	private drawSetting({ name, desc, control }: SettingsItem): void {
		const setting = new Setting(this.containerEl).setName(name);
		if (desc) setting.setDesc(desc);
		const value: unknown = this.plugin.settings[control.key];
		const save = (next: unknown) => this.setControlValue(control.key, next);
		if (control.type === "dropdown") {
			setting.addDropdown(dropdown => dropdown.addOptions(control.options).setValue(stringValue(value)).onChange(save));
		} else if (control.type === "toggle") {
			setting.addToggle(toggle => toggle.setValue(value === true).onChange(save));
		} else {
			setting.addText(text => {
				if (control.type === "number") {
					text.inputEl.type = "number";
					if (control.min !== undefined) text.inputEl.min = String(control.min);
					if (control.step !== undefined) text.inputEl.step = String(control.step);
				} else if (control.type === "text" && control.placeholder) text.setPlaceholder(control.placeholder);
				text.setValue(stringValue(value)).onChange(save);
			});
		}
	}

	private async applySettingValue(key: IsoMeSettingKey, value: unknown): Promise<void> {
		const settings = this.plugin.settings;

		switch (key) {
			case "tileProvider": {
				const id = isTileProviderId(value) ? value : DEFAULT_SETTINGS.tileProvider;
				settings.tileProvider = id;
				if (id !== "custom" && id !== "none") {
					const preset = getProvider(id);
					settings.tileUrl = preset.url;
					settings.tileAttribution = preset.attribution;
				}
				break;
			}
			case "tileUrl":
				settings.tileUrl = stringValue(value).trim() || DEFAULT_SETTINGS.tileUrl;
				break;
			case "tileAttribution":
				settings.tileAttribution = stringValue(value);
				break;
			case "exportsFolder":
				settings.exportsFolder = normalizeVaultFolder(stringValue(value));
				break;
			case "exportFilenamePattern":
				settings.exportFilenamePattern =
					stringValue(value).trim() || DEFAULT_SETTINGS.exportFilenamePattern;
				break;
			case "exportDateFormat":
				settings.exportDateFormat =
					stringValue(value).trim() || DEFAULT_SETTINGS.exportDateFormat;
				break;
			case "exportFolderGranularity":
				settings.exportFolderGranularity = isExportFolderGranularity(value)
					? value
					: DEFAULT_SETTINGS.exportFolderGranularity;
				break;
			case "exportFolderCustomPathTemplate":
				settings.exportFolderCustomPathTemplate = normalizeExportFolderPathTemplate(
					stringValue(value),
				);
				break;
			case "defaultHeight":
				settings.defaultHeight = Math.max(
					1,
					finiteNumber(value, DEFAULT_SETTINGS.defaultHeight),
				);
				break;
			case "defaultZoom":
				settings.defaultZoom = finiteNumber(value, DEFAULT_SETTINGS.defaultZoom);
				break;
			case "mapStyle":
				settings.mapStyle = value === "field-notes" ? "field-notes" : "default";
				break;
			case "streets":
				settings.streets = value === "color" ? "color" : "quiet";
				break;
			case "markerColor":
				settings.markerColor = stringValue(value).trim() || DEFAULT_SETTINGS.markerColor;
				break;
			case "routeColor":
				settings.routeColor = stringValue(value).trim() || DEFAULT_SETTINGS.routeColor;
				break;
			case "outlierColor":
				settings.outlierColor = stringValue(value).trim() || DEFAULT_SETTINGS.outlierColor;
				break;
			case "showDataFiles":
				settings.showDataFiles = value === true;
				this.plugin.showDataFiles();
				break;
			case "showVisitsByDefault":
				settings.showVisitsByDefault = value === true;
				break;
			case "showRoutesByDefault":
				settings.showRoutesByDefault = value === true;
				break;
			case "showOutliersByDefault":
				settings.showOutliersByDefault = value === true;
				break;
			default:
				return;
		}

		await this.plugin.saveSettings();
	}

	private tileProviderDescription(): string {
		const activeProvider = getProvider(this.plugin.settings.tileProvider);
		const parts = ["Pick a basemap. Choose None to avoid tile requests, or Custom to use your own tile URL."];
		if (activeProvider.note) parts.push(activeProvider.note);
		parts.push(
			"Already-open notes keep their current basemap until you reload the note (or Obsidian).",
		);
		return parts.join("\n");
	}
}
