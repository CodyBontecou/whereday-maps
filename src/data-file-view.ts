import { EditableFileView, TFile, WorkspaceLeaf } from "obsidian";
import { loadExport } from "./data-loader";
import { MapRenderChild } from "./render/map-block";
import type { IsoMeSettings } from "./settings";

export const DATA_FILE_VIEW = "whereday-data-file";
/** Obsidian hides these until a plugin can open them. Markdown exports are notes already. */
export const DATA_FILE_EXTENSIONS = ["json", "geojson", "gpx", "csv"];
/** Drawing a whole export of several megabytes as text would freeze the app. */
export const MAX_TEXT = 200_000;

/** Opens a location export as a map, and any other data file as text. Never writes to the file. */
export class DataFileView extends EditableFileView {
	private child: MapRenderChild | null = null;
	private asText = false;
	private isExport = false;
	private version = 0;

	constructor(leaf: WorkspaceLeaf, private settings: () => IsoMeSettings) {
		super(leaf);
	}

	getViewType(): string {
		return DATA_FILE_VIEW;
	}

	getIcon(): string {
		return "file-json";
	}

	canAcceptExtension(extension: string): boolean {
		return DATA_FILE_EXTENSIONS.includes(extension);
	}

	async onLoadFile(file: TFile): Promise<void> {
		const version = this.version;
		await super.onLoadFile(file);
		if (version !== this.version) return; // Closed while it was opening.
		this.asText = false;
		await this.show(file);
	}

	async onUnloadFile(file: TFile): Promise<void> {
		this.clear();
		await super.onUnloadFile(file);
	}

	async onRename(file: TFile): Promise<void> {
		await super.onRename(file);
		await this.show(file);
	}

	onload(): void {
		super.onload();
		// An open map refreshes itself.
		this.registerEvent(this.app.vault.on("modify", file => {
			if (this.file && file === this.file && !this.child) void this.show(this.file);
		}));
	}

	private clear(): void {
		this.version++;
		if (this.child) this.removeChild(this.child);
		this.child = null;
		this.contentEl.empty();
	}

	private async show(file: TFile): Promise<void> {
		this.clear();
		const version = this.version;
		let isExport = false;
		try {
			const data = await loadExport(this.app, file.path);
			isExport = [data.visits, data.points, data.outings].some(list => list?.length);
		} catch { /* Not a location export: show what it says instead. */ }
		if (version !== this.version) return;
		this.isExport = isExport;
		if (isExport && !this.asText) this.showMap(file);
		else await this.showText(file, version);
	}

	private bar(text: string): void {
		const bar = this.contentEl.createDiv({ cls: "wd-file-bar" });
		bar.createSpan({ text });
		if (!this.isExport) return;
		const button = bar.createEl("button", { text: this.asText ? "Show map" : "Show text" });
		button.addEventListener("click", () => {
			this.asText = !this.asText;
			if (this.file) void this.show(this.file);
		});
	}

	private showMap(file: TFile): void {
		this.bar("");
		// The path is complete, so the exports folder must not be put in front of it.
		const settings = { ...this.settings(), exportsFolder: "" };
		this.child = this.addChild(new MapRenderChild(
			this.contentEl.createDiv(), this.app, settings, { source: file.path, auto_refresh: true }, { sourcePath: file.path },
		));
	}

	private async showText(file: TFile, version: number): Promise<void> {
		let text: string;
		try {
			text = await this.app.vault.cachedRead(file);
		} catch (e) {
			text = `Couldn't read this file: ${e instanceof Error ? e.message : String(e)}`;
		}
		if (version !== this.version) return;
		const count = (n: number) => n.toLocaleString("en-US");
		this.bar(text.length > MAX_TEXT
			? `Read-only. Showing the first ${count(MAX_TEXT)} of ${count(text.length)} characters.`
			: "Read-only");
		this.contentEl.createEl("pre", { cls: "wd-file-text", text: text.slice(0, MAX_TEXT) });
	}
}
