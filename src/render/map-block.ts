import { renderVisualization } from "./visualizations";
import { journalRepository, JournalRepository } from "../journal-repository";
import { dayVisits, placeInk, rangeData, dayStayMinutes } from "../journal";
import { renderJournal, renderReceipt } from "./journal";
import * as L from "leaflet";
import { App, MarkdownPostProcessorContext, MarkdownRenderChild } from "obsidian";
import { DataLoadError, loadExports, resolveExportPaths } from "../data-loader";
import { IsoMeSettings, resolveTileLayer } from "../settings";
import { BlockConfig, ExportShape, Visit } from "../types";
import { anchorDate, localDay, noteSources, parseDay } from "../atlas";
import { SourceRefresh } from "../source-refresh";
import { insertPlaceLinks } from "../place-links";
import { renderAtlasPanels } from "./atlas-panels";
import { renderHeatmap } from "./heatmap";
import {
	buildControls,
	collectDays,
	DEFAULT_FILTER,
	filterData,
	FilterState,
} from "./controls";
import { addBasemap } from "./basemap";
import { cssColor, isDark } from "./theme";
import { renderOutlierMarkers } from "./outliers";
import { outingEndpoints, renderOutingEndpoints, renderOutingSummaries } from "./outings";
import { renderRoutes } from "./routes";
import { computeStats, statsLine } from "./stats-bar";
import { renderVisitMarkers, renderPlaceMarkers, buildVisitPopup, hiddenMarkers, NUMBERED_PLACES, PlaceMarker } from "./visits";
import { renderPicker } from "./picker";
import { quietStreets, resolveStyle } from "../look";
import { dayPeriod, daySpan, groupPlaces, kmLabel, mapPeriods, Period, Periods, periodTitle, Place, placeLabel, PlaceTime, placeTimes, plural, rangeTitle, spanLabel, visitsIn } from "../places";

const isLarge = (data: ExportShape) => (data.visits?.length ?? 0) + (data.points?.length ?? 0) > 5000;
const KEEP_GOING_KEY = "whereday-maps-keep-going-hidden";

export class MapRenderChild extends MarkdownRenderChild {
	private map: L.Map | null = null;
	private widgetDispose: (() => void) | null = null;
	private dynamicLayers: L.LayerGroup | null = null;
	private fullData: ExportShape | null = null;
	private archiveData: ExportShape | null = null;
	private outingPanel: HTMLElement | null = null;
	private filter: FilterState = { ...DEFAULT_FILTER };
	private hasFitInitial = false;
	private field = false;
	private filtered: { filter: FilterState; data: ExportShape } | null = null;
	private periods: Periods = { unit: "day", items: [] };
	private period: Period | null = null;
	/** Places of the data left after the time-of-day filter. */
	private grouped: { data: ExportShape; places: Place[] } | null = null;
	private markPicked: ((key: string | null) => void) | null = null;
	private caption: { label: HTMLElement; detail: HTMLElement } | null = null;
	private statsEl: HTMLElement | null = null;
	private controlsEl: HTMLElement | null = null;
	private placeMarkers: PlaceMarker[] = [];
	private placeList: HTMLElement | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private intersectionObserver: IntersectionObserver | null = null;
	private layoutRefreshRaf: number | null = null;
	private layoutRefreshTimers: number[] = [];
	private renderVersion = 0;
	private atlasPanel: HTMLElement | null = null;
	private journalPanel: HTMLElement | null = null;
	private receiptPanel: HTMLElement | null = null;
	private journalStore: JournalRepository | null = null;
	private selectedDay: string | null = null;
	private loadError: HTMLElement | null = null;
	private focusLayer: L.LayerGroup | null = null;
	private stopPlayback: (() => void) | null = null;
	private watcher: SourceRefresh | null = null;
	private referenceDate = new Date();

	constructor(
		containerEl: HTMLElement,
		private app: App,
		private settings: IsoMeSettings,
		private cfg: BlockConfig,
		private ctx: Pick<MarkdownPostProcessorContext, "sourcePath">,
	) {
		super(containerEl);
	}

	onload(): void {
		this.containerEl.addClass("iso-me-block");
		if (typeof window !== "undefined") this.registerDomEvent(window, "resize", () => this.queueLayoutRefresh());
		if (this.cfg.auto_refresh) {
			this.watcher = new SourceRefresh(
				() => resolveExportPaths(this.app, this.sources(), this.settings),
				() => { void this.render(++this.renderVersion); },
			);
			this.registerEvent(this.app.vault.on("modify", file => this.watcher?.changed(file.path, "modify")));
			this.registerEvent(this.app.vault.on("create", file => this.watcher?.changed(file.path, "create")));
			this.registerEvent(this.app.vault.on("delete", file => this.watcher?.changed(file.path, "delete")));
			this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.watcher?.changed(file.path, "rename", oldPath)));
		}
		// Marker colors come from the theme, so draw them again when it changes.
		const { workspace } = this.app;
		if (typeof workspace?.on === "function") this.registerEvent(workspace.on("css-change", () => { if (!this.cfg.journal) this.applyFilter("keep"); }));
		void this.render(++this.renderVersion);
	}

	onunload(): void {
		// Invalidate pending file reads before removing DOM/map resources.
		this.renderVersion++;
		this.watcher?.dispose();
		this.watcher = null;
		this.clearView();
	}

	private sources(): string[] {
		const sources = [...(this.cfg.source ? [this.cfg.source] : []), ...(this.cfg.sources ?? [])];
		return noteSources(sources, this.ctx.sourcePath ?? "", this.cfg.date);
	}

	private clearView(): void {
		this.widgetDispose?.(); this.widgetDispose = null;
		this.stopPlayback?.(); this.stopPlayback = null;
		this.disconnectLayoutWatchers();
		if (this.map) {
			this.map.remove();
			this.map = null;
		}
		this.dynamicLayers = null;
		this.fullData = null;
		this.archiveData = null;
		this.outingPanel = null;
		this.atlasPanel = null;
		this.journalPanel = null;
		this.receiptPanel = null;
		this.loadError = null;
		this.focusLayer = null;
		this.grouped = null;
		this.filtered = null;
		this.statsEl = null;
		this.markPicked = null;
		this.caption = null;
		this.controlsEl = null;
		this.placeList = null;
		this.hasFitInitial = false;
		this.containerEl.empty();
	}

	private async render(version: number): Promise<void> {
		const previous = this.archiveData ?? undefined;
		if (!this.cfg.source && !this.cfg.sources?.length) {
			this.renderError(
				"Missing required `source:` (or `sources:`) key. Point it at a Whereday export file (.json, .geojson, .csv, .md, or .gpx). To see an example, run “Create sample note” from the command palette.",
			);
			return;
		}

		let data: ExportShape;
		try {
			this.referenceDate = anchorDate(this.ctx.sourcePath ?? "", this.cfg.date);
			data = await loadExports(this.app, this.sources(), this.settings);
			// A file this view already read may be half synced: keep the last good view instead of quietly losing its data.
			const lost = data.receipt?.skipped?.find(s => previous?.sourcePaths?.includes(s.path));
			if (lost) throw new DataLoadError(`${lost.path}: ${lost.reason}`, lost.path);
			data = rangeData(data,this.cfg.from,this.cfg.until);
			if (!this.cfg.view && (this.cfg.journal || this.cfg.show_review || this.cfg.show_passports || this.cfg.show_chapters || this.cfg.show_recall)) {
				this.journalStore = journalRepository(this.app);
				await this.journalStore.load();
				this.journalStore.adoptVisitIds(data.visits ?? []);
			}
		} catch (e) {
			if (version !== this.renderVersion) return;
			const msg =
				e instanceof DataLoadError
					? e.message
					: e instanceof Error
						? e.message
						: String(e);
			if (previous && (this.map || this.widgetDispose)) {
				this.loadError?.remove();
				this.loadError = this.containerEl.createEl("p", { text: `Refresh failed · showing last successful snapshot. ${msg}`, cls: "iso-me-error" });
				this.loadError.setAttribute("role", "alert");
				this.receiptPanel?.prepend(this.loadError);
			} else this.renderError(msg);
			return;
		}

		if (version !== this.renderVersion) return;

		this.clearView();
		this.field = resolveStyle(this.cfg, this.settings.mapStyle) === "field-notes";
		if (this.field) this.containerEl.addClass("wd-appearance");
		else {
			this.containerEl.removeClass("wd-appearance");
			if (this.settings.markerColor) this.containerEl.style.setProperty("--wd-on", this.settings.markerColor);
			if (this.settings.routeColor) this.containerEl.style.setProperty("--wd-route", this.settings.routeColor);
		}
		if (this.field && !this.cfg.journal && !this.cfg.view) this.containerEl.addClass("wd-field-map");
		if (this.cfg.title && !this.cfg.view) this.containerEl.createEl("h4", { text: this.cfg.title, cls: "iso-me-title" });
		if (!this.selectedDay) this.selectedDay = localDay(this.referenceDate);
		const skipped = data.receipt?.skipped ?? [];
		this.watcher?.track([...(data.sourcePaths ?? []), ...skipped.map(s => s.path)]);
		if (skipped.length) {
			const details = this.containerEl.createEl("details", { cls: "iso-me-skipped" });
			details.createEl("summary", { text: `Skipped ${skipped.length} ${skipped.length === 1 ? "file that isn't a readable export" : "files that aren't readable exports"}` });
			for (const s of skipped) details.createEl("p", { text: `${s.path} · ${s.reason}` });
		}
		if (this.cfg.view ? this.cfg.show_receipt === true : (this.cfg.show_receipt ?? this.cfg.journal)) {
			this.receiptPanel = this.containerEl.createDiv({ cls: "wd-receipt" });
			renderReceipt(this.receiptPanel, data, () => { void this.render(++this.renderVersion); }, previous);
		}

		if (this.cfg.view) {
			this.archiveData = data; this.fullData = data;
			this.widgetDispose = renderVisualization(this.containerEl, data, this.cfg, parseDay(this.selectedDay) ?? this.referenceDate, this.settings, day => { this.selectedDay = day; });
			return;
		}

		if ((data.visits?.length ?? 0) === 0 && (data.points?.length ?? 0) === 0 && (data.outings?.length ?? 0) === 0) {
			this.renderEmpty("Export contains no visits, location points, or outing summaries.");
			return;
		}

		this.archiveData = data;
		const daily = [this.cfg.source ?? "", ...(this.cfg.sources ?? [])].some(source => source.trim().toLowerCase() === "note-date");
		if (daily) {
			data = filterData(data, { ...DEFAULT_FILTER, day: localDay(this.referenceDate) });
		}
		this.fullData = data;

		if (!this.cfg.journal) {
			const today = localDay(this.referenceDate);
			this.periods = daily ? { unit: "day", items: [dayPeriod(today)] } : mapPeriods(data, this.cfg.from, this.cfg.until);
			// A refresh keeps the chosen day when it is still there.
			const chosen = this.period;
			this.period = chosen && (this.periods.items.find(p => p.key === chosen.key) ?? (collectDays(data).includes(chosen.key) ? chosen : null));
		}

		if (data.outings?.length && this.cfg.show_outings !== false) {
			this.outingPanel = this.containerEl.createDiv({ cls: "iso-me-outings" });
		}

		if (this.cfg.show_timeline || this.cfg.on_this_day || this.cfg.place_links || this.cfg.playback || this.cfg.show_dashboard || this.cfg.heatmap) {
			this.atlasPanel = this.containerEl.createDiv({ cls: "whereday-atlas-panels" });
		}
		if (this.journalStore && (this.cfg.journal || this.cfg.show_review || this.cfg.show_passports || this.cfg.show_chapters || this.cfg.show_recall)) {
			this.containerEl.addClass("wd-has-journal");
			this.journalPanel = this.containerEl.createDiv({ cls: "wd-journal" });
		}
		if (this.field && !this.cfg.journal) this.buildCaption();
		const mapEl = this.containerEl.createDiv({ cls: "iso-me-map" });
		mapEl.style.height = `${this.cfg.height ?? this.settings.defaultHeight}px`;

		const map = L.map(mapEl, {
			zoomControl: true,
			attributionControl: true,
			scrollWheelZoom: false,
			// One canvas instead of an SVG element per shape keeps years of data smooth.
			preferCanvas: isLarge(data),
		});
		if (!this.cfg.journal) this.buildBelowMap(data);
		// Only a map of the whole export knows where it ends.
		if (data.detectedFormat === "google-timeline" && !this.cfg.journal && !daily && !this.cfg.from && !this.cfg.until) this.renderKeepGoing(data);
		this.map = map;

		const tileLayer = resolveTileLayer(this.settings, {
			tile_provider: this.cfg.tile_provider,
			tile_url: this.cfg.tile_url,
			tile_attribution: this.cfg.tile_attribution,
		});
		const showProblem = (message: string) => {
			if (this.map !== map) return;
			const notice = this.containerEl.createDiv({ cls: "iso-me-basemap-notice", text: message });
			notice.setAttribute("role", "status");
			mapEl.before(notice);
		};
		if (quietStreets(tileLayer.url, this.cfg.streets, this.settings.streets)) mapEl.addClass("wd-quiet-streets");
		if (!addBasemap(map, tileLayer, showProblem)) {
			mapEl.addClass("iso-me-map-offline");
			const notice = this.containerEl.createDiv({
				cls: "iso-me-basemap-notice",
				text: this.cfg.tile_provider
					? "Streets are off for this map. No map tiles are requested."
					: "Streets are off. To show them, choose a tile provider in the settings for Whereday Maps.",
			});
			notice.setAttribute("role", "note");
			mapEl.before(notice);
		}

		map.on("zoomend", () => this.declutter());
		this.dynamicLayers = L.layerGroup().addTo(map);
		this.focusLayer = L.layerGroup().addTo(map);

		this.applyFilter();

		this.installLayoutWatchers(mapEl);
		this.scheduleInitialLayoutRefresh();
	}

	private installLayoutWatchers(mapEl: HTMLElement): void {
		this.disconnectLayoutWatchers();

		if (typeof ResizeObserver !== "undefined") {
			this.resizeObserver = new ResizeObserver(() => {
				this.queueLayoutRefresh();
			});
			this.resizeObserver.observe(mapEl);
			this.resizeObserver.observe(this.containerEl);
		}

		if (typeof IntersectionObserver !== "undefined") {
			this.intersectionObserver = new IntersectionObserver((entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					this.queueLayoutRefresh();
				}
			});
			this.intersectionObserver.observe(mapEl);
		}

	}

	private scheduleInitialLayoutRefresh(): void {
		// Obsidian reading mode can finish code-block post-processing before the
		// preview pane has reached its final width/visibility. Leaflet caches that
		// early size, leaving only the top-left tiles painted until a later edit-mode
		// toggle forces a reflow. Re-check for a short window so maps recover once
		// the note, scroll container, and any surrounding callouts/layout settle.
		this.queueLayoutRefresh();
		for (const delay of [50, 150, 300, 600, 1000]) {
			const timer = window.setTimeout(() => {
				this.queueLayoutRefresh();
			}, delay);
			this.layoutRefreshTimers.push(timer);
		}
	}

	private queueLayoutRefresh(): void {
		if (!this.map || this.layoutRefreshRaf !== null) return;

		this.layoutRefreshRaf = window.requestAnimationFrame(() => {
			this.layoutRefreshRaf = null;
			this.refreshMapLayout();
		});
	}

	private refreshMapLayout(): void {
		const map = this.map;
		if (!map) return;

		if (!this.hasUsableMapSize(map)) return;

		map.invalidateSize({ pan: false, debounceMoveend: true });

		// If the initial bounds fit was attempted while Obsidian had the map in a
		// hidden/zero-sized layout, retry it once the container becomes measurable.
		if (!this.hasFitInitial) {
			this.applyFilter();
		}
	}

	private hasUsableMapSize(map: L.Map): boolean {
		const rect = map.getContainer().getBoundingClientRect();
		return rect.width > 0 && rect.height > 0;
	}

	private disconnectLayoutWatchers(): void {
		if (this.layoutRefreshRaf !== null) {
			window.cancelAnimationFrame(this.layoutRefreshRaf);
			this.layoutRefreshRaf = null;
		}
		for (const timer of this.layoutRefreshTimers) {
			window.clearTimeout(timer);
		}
		this.layoutRefreshTimers = [];

		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.intersectionObserver?.disconnect();
		this.intersectionObserver = null;
	}

	/** Date on one side, places and distance on the other. Above a field notes map, under a default one. */
	private buildCaption(): void {
		if (this.cfg.show_caption === false) return;
		const line = this.containerEl.createDiv({ cls: "wd-caption" });
		line.setAttribute("role", "status");
		this.caption = { label: line.createEl("strong"), detail: line.createSpan() };
	}

	private buildBelowMap(data: ExportShape): void {
		if (!this.field) this.buildCaption();
		if (this.cfg.show_stats) this.statsEl = this.containerEl.createEl("p", { cls: "wd-stats" });
		if (this.periods.items.length > 1 && this.cfg.picker !== false) {
			this.markPicked = renderPicker(this.containerEl, this.periods, data, this.places(data), period => {
				this.period = period;
				this.drawControls();
				this.applyFilter("move");
			});
		}
		if (this.cfg.interactive) {
			this.controlsEl = this.containerEl.createDiv();
			this.drawControls();
		}
		if (this.field) this.placeList = this.containerEl.createDiv({ cls: "wd-places" });
	}

	private drawControls(): void {
		if (!this.controlsEl || !this.fullData) return;
		this.controlsEl.empty();
		const day = this.period && !this.periods.items.includes(this.period) ? this.period.key : null;
		buildControls(this.controlsEl, collectDays(this.fullData), { ...this.filter, day }, state => {
			const { day: chosen, ...time } = state;
			if (chosen) this.period = this.periods.items.find(p => p.key === chosen) ?? dayPeriod(chosen);
			else if (this.period && !this.periods.items.includes(this.period)) this.period = null;
			this.filter = { ...time, day: null };
			this.applyFilter("move");
		}, !this.markPicked || this.periods.unit !== "day");
	}

	/** The same object until the time sliders move, so places are grouped once. */
	private timeFiltered(data: ExportShape): ExportShape {
		if (this.filter.timeStartMin <= 0 && this.filter.timeEndMin >= 1440) return data;
		if (this.filtered?.filter !== this.filter) this.filtered = { filter: this.filter, data: filterData(data, this.filter) };
		return this.filtered.data;
	}

	private places(data: ExportShape): Place[] {
		if (this.grouped?.data !== data) this.grouped = { data, places: groupPlaces(data.visits ?? [], data.exportDate, daySpan(this.cfg.from, this.cfg.until)) };
		return this.grouped.places;
	}

	/** A map outside the journal: places and routes, all of them or one chosen period. */
	private drawPeriod(target: L.LayerGroup, base: ExportShape, filtered: ExportShape): L.LatLngTuple[] {
		const { period, periods, field } = this, el = this.containerEl, bounds: L.LatLngTuple[] = [];
		const showVisits = this.cfg.show_visits ?? this.settings.showVisitsByDefault;
		const showRoutes = this.cfg.show_routes ?? this.settings.showRoutesByDefault;
		const on = cssColor(el, "--wd-on", "#7852ee"), off = cssColor(el, "--wd-off", "#8a8a8f"), halo = cssColor(el, "--wd-paper", "#ffffff"), route = cssColor(el, "--wd-route", on);
		const add = (coordinates: L.LatLngTuple[]) => { for (const coordinate of coordinates) bounds.push(coordinate); };
		const places = this.places(base), times = placeTimes(places, period, base.exportDate), days = this.byDay();
		// Other days stay on the map in grey, as long as there are few enough to read.
		const context = !!period && periods.items.includes(period) && days, strong = days && (!!period || periods.items.length < 2);

		// Years of routes cover the places they connect, so a long history draws them only when asked.
		if (showRoutes && (days || periods.unit === "month" || this.cfg.show_routes === true || !showVisits || !places.length)) {
			const line = { color: route, halo, dash: field ? "1 6" : undefined };
			if (context) {
				const rest = (base.points ?? []).filter(p => { const t = Date.parse(p.timestamp); return !p.isOutlier && (t < period.start || t >= period.end); });
				renderRoutes(target, rest, { ...line, color: off, weight: 2, opacity: 0.25 });
			}
			const chosen = (filtered.points ?? []).filter(p => !p.isOutlier);
			add(renderRoutes(target, chosen, { ...line, weight: strong ? 3 : 2, opacity: strong ? 1 : days ? 0.5 : 0.4, ends: !places.length && strong }));
		}
		if (showVisits) {
			const drawn = renderPlaceMarkers(target, times, { color: on, off, halo, numbered: field, by: days ? "minutes" : "visits", rest: context });
			this.placeMarkers = drawn.markers;
			add(drawn.bounds);
		}
		this.updateText(filtered, times.filter(t => t.visits.length));
		this.markPicked?.(period ? (periods.items.includes(period) ? period.key : "") : null);
		return bounds;
	}

	/** Days are on show: the picker offers them, or one was chosen from the Day menu of a longer history. */
	private byDay(): boolean {
		return this.periods.unit === "day" || (!!this.period && !this.periods.items.includes(this.period));
	}

	private declutter(): void {
		const { map, dynamicLayers: layers } = this;
		if (!map || !layers || !this.hasFitInitial || !this.placeMarkers.length) return;
		const hidden = hiddenMarkers(this.placeMarkers, at => map.latLngToLayerPoint(at));
		// Drawing order is the order added, so put every marker back when any returns.
		const next = this.placeMarkers.filter(m => !hidden.has(m));
		if (next.length === this.placeMarkers.length && next.every(m => layers.hasLayer(m.layer))) return;
		for (const m of this.placeMarkers) layers.removeLayer(m.layer);
		for (const m of next) layers.addLayer(m.layer);
	}

	private updateText(filtered: ExportShape, times: PlaceTime[]): void {
		const { caption, period, periods, statsEl } = this, stats = computeStats(filtered), byDay = this.byDay();
		if (caption) {
			const places = plural(times.length, "place"), visits = times.reduce((sum, t) => sum + t.visits.length, 0);
			caption.label.textContent = period ? periodTitle(period, byDay ? "day" : periods.unit) : rangeTitle(periods);
			caption.detail.textContent = [
				times.length ? (byDay ? places : `${plural(visits, "visit")} to ${places}`) : "",
				stats.totalDistanceKm > 0 ? kmLabel(stats.totalDistanceKm) : "",
				!times.length && filtered.outings?.length ? plural(filtered.outings.length, "outing") : "",
			].filter(Boolean).join(", ") || "Nothing recorded";
		}
		if (statsEl) statsEl.textContent = statsLine(stats);
		const list = this.placeList;
		if (!list) return;
		list.empty();
		const ranked = times.slice().sort((a, b) => a.place.rank - b.place.rank).filter(t => t.place.rank <= NUMBERED_PLACES);
		const row = (parent: HTMLElement, { place, visits, minutes }: PlaceTime) => {
			const item = parent.createEl("li", { cls: place.rank === 1 ? "is-main" : "" });
			item.createEl("b", { text: String(place.rank) });
			item.createSpan({ text: placeLabel(place) });
			item.createSpan({ text: minutes > 0 ? spanLabel(minutes) : plural(visits.length, "visit") });
		};
		const first = list.createEl("ol");
		for (const time of ranked.slice(0, 8)) row(first, time);
		if (ranked.length > 8) {
			const more = list.createEl("details");
			more.createEl("summary", { text: `${ranked.length - 8} more` });
			const rest = more.createEl("ol");
			for (const time of ranked.slice(8)) row(rest, time);
		}
	}

	/** `move` keeps the view steady unless the chosen period is elsewhere or tiny; `keep` never moves it. */
	private applyFilter(view: "fit" | "move" | "keep" = "fit"): void {
		this.drawLayers(view);
		this.declutter();
	}

	private drawLayers(view: "fit" | "move" | "keep"): void {
		const map = this.map;
		const target = this.dynamicLayers;
		if (!map || !target || !this.fullData) return;

		try {
			this.stopPlayback?.(); this.stopPlayback = null;
			this.focusLayer?.clearLayers();
			target.clearLayers();
			this.placeMarkers = [];

			const base = this.timeFiltered(this.fullData);
			let filtered = base;
			const period = this.period;
			if (period && !this.cfg.journal) {
				const inside = (iso: string) => { const time = Date.parse(iso); return time >= period.start && time < period.end; };
				filtered = { ...base, visits: base.visits && visitsIn(base.visits, period, base.exportDate), points: base.points?.filter(p => inside(p.timestamp)) ?? null, outings: base.outings?.filter(o => inside(o.startedAt)) };
			}
			if (this.cfg.journal && this.selectedDay) {
				filtered = filterData(this.fullData, { ...this.filter, day: this.selectedDay });
				filtered.visits = dayVisits(this.fullData, this.selectedDay).filter(v => {
					const minutes = dayStayMinutes(v,this.selectedDay!,this.fullData!.exportDate);
					return minutes === null || minutes >= (this.cfg.min_stop_minutes ?? 1);
				});
			}
			if (this.journalPanel && this.journalStore) {
				renderJournal(this.journalPanel, this.archiveData ?? this.fullData, this.cfg, this.selectedDay ?? localDay(this.referenceDate), this.journalStore, {
					focus: visit => this.focusVisit(visit),
					minimum: minutes => { this.cfg.min_stop_minutes = minutes; this.applyFilter(); },
					day: day => { this.selectedDay = day; this.hasFitInitial = false; this.applyFilter(); },
					open: async path => { await this.app.workspace.openLinkText(path, this.ctx.sourcePath ?? ""); },
					refresh: () => this.applyFilter(),
				});
			}

			const showOutliers = this.settings.showOutliersByDefault;
			const allPoints = filtered.points ?? [];
			const cleanPoints = allPoints.filter((p) => !p.isOutlier);
			const outlierPoints = allPoints.filter((p) => p.isOutlier);

			const bounds: L.LatLngTuple[] = [];
			let densityCaption = "";
			if (this.cfg.heatmap) {
				const density = renderHeatmap(target, filtered);
				bounds.push(...density.bounds); densityCaption = density.caption;
			}
			const outings = this.cfg.show_outings !== false ? filtered.outings ?? [] : [];
			if (this.outingPanel) {
				renderOutingSummaries(this.outingPanel, outings, (outing) => {
					const coordinates = outingEndpoints(outing).map((e) => e.coordinate);
					if (coordinates.length === 1) map.setView(coordinates[0], this.cfg.zoom ?? 14);
					else if (coordinates.length > 1) map.fitBounds(L.latLngBounds(coordinates), { padding: [20, 20] });
				});
			}
			if (outings.length > 0) {
				bounds.push(...renderOutingEndpoints(target, outings, cssColor(this.containerEl, "--wd-route", "#7852ee")));
			}

			// Not push(...): years of points are more arguments than a call can take.
			const add = (coordinates: L.LatLngTuple[]) => { for (const coordinate of coordinates) bounds.push(coordinate); };
			if (this.cfg.journal) {
				const color = cssColor(this.containerEl, "--wd-text", "#1b2742");
				if (this.cfg.show_routes ?? this.settings.showRoutesByDefault) add(renderRoutes(target, cleanPoints, { color, halo: color, weight: 2.5, opacity: 0.9, dash: this.field ? "1 6" : undefined }));
				if (this.cfg.show_visits ?? this.settings.showVisitsByDefault) add(renderVisitMarkers(target, filtered.visits ?? [], visit => journalColor(this.containerEl, placeInk(visit, this.journalStore?.snapshot.places))));
			} else add(this.drawPeriod(target, base, filtered));

			if (showOutliers && outlierPoints.length > 0) {
				bounds.push(
					...renderOutlierMarkers(target, outlierPoints, this.settings.outlierColor),
				);
			}

			if (this.atlasPanel) {
				let cursor: L.CircleMarker | null = null;
				this.stopPlayback = renderAtlasPanels(this.atlasPanel, filtered, this.archiveData ?? this.fullData, this.cfg, this.referenceDate, {
					focus: visit => this.focusVisit(visit),
					insertPlaces: targets => insertPlaceLinks(this.app, this.ctx.sourcePath ?? "", targets),
					openPlace: path => { void this.app.workspace.openLinkText(path, this.ctx.sourcePath ?? "").catch(e => this.renderError(e instanceof Error ? e.message : String(e))); },
					point: point => {
						const coordinate: L.LatLngTuple = [point.latitude, point.longitude];
						if (!cursor) cursor = L.circleMarker(coordinate, { radius: 7, color: "#ffffff", weight: 3, fillColor: "#7c3aed", fillOpacity: 1 }).addTo(target);
						else { cursor.setLatLng(coordinate); map.panTo(coordinate); }
					},
				});
				if (densityCaption) this.atlasPanel.createEl("p", { text: densityCaption, cls: "whereday-caption" });
			}

			if (bounds.length === 0 || this.cfg.auto_fit === false) {
				if (!this.hasFitInitial) {
					const center = this.cfg.center ?? this.settings.defaultCenter;
					map.setView(center, this.cfg.zoom ?? this.settings.defaultZoom);
					this.hasFitInitial = true;
				}
				return;
			}

			if (!this.hasUsableMapSize(map)) {
				// Leaflet needs a real container size to calculate a bounds-based zoom.
				// Obsidian can render post-processors before the pane is visible, so leave
				// the initial fit pending for the layout watcher instead of falling back to
				// the configured/default home center.
				return;
			}

			if (view !== "fit" && this.hasFitInitial) {
				if (view === "keep") return;
				const chosen = L.latLngBounds(bounds), near = map.getBounds().contains(chosen) && map.getBoundsZoom(chosen) - map.getZoom() < 2.5;
				if (this.period && near) return;
			}
			if (bounds.length === 1) {
				map.setView(bounds[0], this.cfg.zoom ?? 14);
			} else {
				map.fitBounds(L.latLngBounds(bounds), { padding: [20, 20] });
			}
			this.hasFitInitial = true;
		} catch {
			// Layer rendering is best-effort; show at least the basemap.
			if (!this.hasFitInitial) {
				map.setView(
					this.cfg.center ?? this.settings.defaultCenter,
					this.cfg.zoom ?? this.settings.defaultZoom,
				);
				this.hasFitInitial = true;
			}
		}
	}

	private focusVisit(visit: Visit): void {
		if (!this.map || !this.focusLayer) return;
		this.focusLayer.clearLayers();
		const coordinate: L.LatLngTuple = [visit.latitude, visit.longitude];
		this.map.setView(coordinate, this.cfg.zoom ?? 14);
		L.circleMarker(coordinate, { radius: 12, color: cssColor(this.containerEl, "--wd-on", "#7852ee"), weight: 3, fillOpacity: 0.6 })
			.bindPopup(buildVisitPopup(visit)).addTo(this.focusLayer).openPopup();
		this.map.getContainer().scrollIntoView({ block: "nearest" });
	}

	/** Google stops at the export. One dismissible line says how to continue from there. */
	private renderKeepGoing(data: ExportShape): void {
		if (this.app.loadLocalStorage(KEEP_GOING_KEY)) return;
		let last = -Infinity;
		for (const v of data.visits ?? []) last = Math.max(last, Date.parse(v.arrivedAt) || -Infinity);
		for (const p of data.points ?? []) last = Math.max(last, Date.parse(p.timestamp) || -Infinity);
		if (!Number.isFinite(last)) return;
		const line = this.containerEl.createEl("p", { cls: "whereday-caption wd-keep-going" });
		line.createSpan({ text: `Google Timeline ends ${new Date(last).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}. Keep it going with ` });
		line.createEl("a", { text: "Whereday", href: "https://whereday.com" });
		line.createSpan({ text: ", from the maker of this plugin. " });
		const hide = line.createEl("button", { text: "Hide" });
		hide.type = "button";
		hide.addEventListener("click", () => { this.app.saveLocalStorage(KEEP_GOING_KEY, true); line.remove(); });
	}

	private renderError(message: string): void {
		this.containerEl.createDiv({
			cls: "iso-me-error",
			text: `Whereday: ${message}`,
		});
	}

	private renderEmpty(message: string): void {
		this.containerEl.createDiv({
			cls: "iso-me-empty",
			text: message,
		});
	}
}

function journalColor(el: HTMLElement, index: number): string {
	return (isDark(el) ? ["#ECE6D8", "#F0805F", "#E0B565", "#9DC097"] : ["#1E2B45", "#C2462A", "#B7862B", "#5E7F5A"])[index];
}
