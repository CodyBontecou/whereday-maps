import { Notice, Plugin } from "obsidian";
import {
	isExportFolderGranularity,
	normalizeExportFolderPathTemplate,
	normalizeVaultFolder,
} from "./export-layout";
import { DATA_FILE_EXTENSIONS, DATA_FILE_VIEW, DataFileView } from "./data-file-view";
import { parseBlockConfig } from "./parser";
import { MapRenderChild } from "./render/map-block";
import { openSample } from "./sample";
import { BlockConfig } from "./types";
import {
	DEFAULT_SETTINGS,
	OLD_MARKER_COLOR,
	OLD_ROUTE_COLOR,
	findProviderByUrl,
	getProvider,
	isKeylessCarto,
	isTileProviderId,
	IsoMeSettings,
	IsoMeSettingTab,
} from "./settings";

export default class IsoMeMapsPlugin extends Plugin {
	settings: IsoMeSettings = DEFAULT_SETTINGS;
	private dataFilesShown = false;

	async onload(): Promise<void> {
		await this.loadSettings();

		// Keep existing vaults working; the plugin ID and saved settings stay stable.
		for (const language of ["whereday", "iso-me"]) {
			this.registerMarkdownCodeBlockProcessor(language, (source, el, ctx) => {
				let cfg: BlockConfig;
				try {
					cfg = parseBlockConfig(source);
				} catch (e) {
					el.createEl("p", { cls: "iso-me-error", text: `Whereday: ${e instanceof Error ? e.message : String(e)}` });
					return;
				}
				const child = new MapRenderChild(el, this.app, this.settings, cfg, ctx);
				ctx.addChild(child);
			});
		}

		for (const [view,label] of [["stay-strip","Stay Strip"],["day-dial","Day Dial"],["route-card","Route Card"],["return-calendar","Return Calendar"],["weekly-rhythm","Weekly Rhythm"]]) {
			this.addCommand({
				id: `insert-${view}`, name: `Insert ${label}`,
				editorCallback: editor => editor.replaceSelection(["```whereday", `source: ${JSON.stringify(this.settings.exportsFolder || "exports")}`, `view: ${view}`, ...(view === "route-card" ? ["tile_provider: osm"] : []), "```", ""].join("\n")),
			});
		}
		this.addCommand({
			id: "insert-field-journal",
			name: "Insert Field Journal",
			editorCallback: editor => editor.replaceSelection([
				"```whereday", `source: ${JSON.stringify(this.settings.exportsFolder || "exports")}`,
				"journal: true", "show_receipt: true", "auto_refresh: true", "tile_provider: none", "```", ""
			].join("\n")),
		});
		this.addCommand({
			id: "create-sample-note",
			name: "Create sample note",
			callback: () => {
				openSample(this.app).catch(e => new Notice(`Whereday: ${e instanceof Error ? e.message : String(e)}`));
			},
		});
		this.addSettingTab(new IsoMeSettingTab(this.app, this));

		this.registerView(DATA_FILE_VIEW, leaf => new DataFileView(leaf, () => this.settings));
		// Two plugins can't claim one extension. Waiting lets the others go first, so theirs keep working.
		this.app.workspace.onLayoutReady(() => this.showDataFiles());
	}

	/** Lists data files in the file explorer. Obsidian can only undo this by unloading the plugin. */
	showDataFiles(): void {
		if (!this.settings.showDataFiles || this.dataFilesShown) return;
		this.dataFilesShown = true;
		for (const extension of DATA_FILE_EXTENSIONS) {
			try {
				this.registerExtensions([extension], DATA_FILE_VIEW);
			} catch { /* Another plugin already opens these. */ }
		}
	}

	async loadSettings(): Promise<void> {
		const data = (await this.loadData()) as Partial<IsoMeSettings> | null;
		const fresh = !data || Object.keys(data).length === 0;
		// An existing install without a saved URL must not pick up the default provider's.
		this.settings = { ...DEFAULT_SETTINGS, ...(fresh ? {} : { tileUrl: "", tileAttribution: "" }), ...(data ?? {}) };
		let dirty = false;
		const hasSavedUrl = typeof data?.tileUrl === "string" && data.tileUrl.trim().length > 0;
		// Fresh installs use the default street map. Older installs without a provider
		// retain the one implied by their URL, including custom hosts, or stay local.
		// Do not replace a user's network/privacy choice with the new default.
		if (fresh) {
			dirty = true;
		} else if (!isTileProviderId(data?.tileProvider)) {
			const match = hasSavedUrl ? findProviderByUrl(this.settings.tileUrl) : undefined;
			this.settings.tileProvider = match ? match.id : hasSavedUrl ? "custom" : "none";
			dirty = true;
		}
		// Some saved settings name a preset without storing its URL. Restore that
		// preset, not the URL of the default provider.
		if (this.settings.tileProvider !== "none" && this.settings.tileProvider !== "custom" && !hasSavedUrl) {
			const preset = getProvider(this.settings.tileProvider);
			this.settings.tileUrl = preset.url;
			this.settings.tileAttribution = data?.tileAttribution ?? preset.attribution;
			dirty = true;
		}
		// CARTO was the default up to 0.7.15 and now needs an API key, so those maps
		// lost their streets. Switch keyless CARTO settings to OpenStreetMap once;
		// custom URLs (including CARTO with a key), None and later choices stay.
		if (!this.settings.cartoMigrated) {
			if (isKeylessCarto(this.settings)) {
				const osm = getProvider("osm");
				this.settings.tileProvider = osm.id;
				this.settings.tileUrl = osm.url;
				this.settings.tileAttribution = osm.attribution;
			}
			this.settings.cartoMigrated = true;
			dirty = true;
		}
		// Maps now use the theme's accent. A color someone picked stays, and so does a later choice of the old ones.
		if (!this.settings.accentMigrated) {
			if (this.settings.markerColor.toLowerCase() === OLD_MARKER_COLOR) this.settings.markerColor = "";
			if (this.settings.routeColor.toLowerCase() === OLD_ROUTE_COLOR) this.settings.routeColor = "";
			this.settings.accentMigrated = true;
			dirty = true;
		}
		if (!isExportFolderGranularity(this.settings.exportFolderGranularity)) {
			this.settings.exportFolderGranularity =
				DEFAULT_SETTINGS.exportFolderGranularity;
			dirty = true;
		}
		const normalizedExportsFolder = normalizeVaultFolder(this.settings.exportsFolder);
		if (normalizedExportsFolder !== this.settings.exportsFolder) {
			this.settings.exportsFolder = normalizedExportsFolder;
			dirty = true;
		}
		const normalizedFolderTemplate = normalizeExportFolderPathTemplate(
			this.settings.exportFolderCustomPathTemplate,
		);
		if (normalizedFolderTemplate !== this.settings.exportFolderCustomPathTemplate) {
			this.settings.exportFolderCustomPathTemplate = normalizedFolderTemplate;
			dirty = true;
		}
		if (dirty) await this.saveSettings();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}
