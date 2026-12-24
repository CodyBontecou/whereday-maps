import { App, normalizePath } from "obsidian";
import { ExportShape, LocationPoint, Visit } from "./types";

export const SAMPLE_FOLDER = "Whereday sample";
const NOTE = `${SAMPLE_FOLDER}/Whereday sample.md`;
const DATA = `${SAMPLE_FOLDER}/sample-data.json`;

/** Invented visits to public places in San Francisco. "Home" is a point in a park. */
const PLACES: Record<string, [number, number]> = {
	"Home": [37.7694, -122.4332],
	"Corner Cafe": [37.7649, -122.4219],
	"Studio": [37.7825, -122.4005],
	"Yerba Buena Gardens": [37.785, -122.4025],
	"Main Library": [37.7793, -122.4157],
	"Ferry Building": [37.7955, -122.3937],
	"Dolores Park": [37.7596, -122.4269],
	"Golden Gate Park": [37.7694, -122.4662],
};
type Stop = [place: string, from: number, until: number];
function stops(weekday: number): Stop[] {
	const work: Stop[] = [["Corner Cafe", 8.5, 9.1], ["Studio", 9.6, 12.4], ["Yerba Buena Gardens", 12.6, 13.3], ["Studio", 13.5, 17.2]];
	const weekend: Stop[] = [["Dolores Park", 10.4, 12.2], ["Golden Gate Park", 13.3, 15.8]];
	const evening: Stop[] = weekday === 2 || weekday === 4 ? [["Main Library", 17.7, 19]] : weekday === 5 ? [["Ferry Building", 17.7, 19.5]] : [];
	return [["Home", 0.3, 8], ...(weekday === 0 || weekday === 6 ? weekend : work), ...evening, ["Home", 20, 23.6]];
}

/** Four weeks in this computer's own timezone, so mornings are mornings everywhere. */
export function sampleExport(): ExportShape {
	const visits: Visit[] = [], points: LocationPoint[] = [];
	for (let day = 1; day <= 28; day++) {
		const at = (hour: number, shift: number) => new Date(2026, 4, day, 0, Math.round(hour * 60) + shift);
		let previous: { place: string; left: Date } | null = null;
		stops(new Date(2026, 4, day).getDay()).forEach(([place, from, until], index) => {
			const arrived = at(from, (day * 7 + index * 5) % 11 - 5), left = at(until, (day * 5 + index * 3) % 9 - 4);
			const [latitude, longitude] = PLACES[place];
			visits.push({ latitude, longitude, arrivedAt: arrived.toISOString(), departedAt: left.toISOString(), durationMinutes: (left.getTime() - arrived.getTime()) / 60000, locationName: place, confirmationStatus: "confirmed" });
			if (previous) {
				const [fromLat, fromLon] = PLACES[previous.place], start = previous.left.getTime();
				for (let step = 0; step <= 14; step++) {
					// Alternate directions, like walking a street grid.
					const along = step / 14, across = Math.min(1, (step + step % 2) / 14);
					points.push({ latitude: fromLat + (latitude - fromLat) * across, longitude: fromLon + (longitude - fromLon) * along, timestamp: new Date(start + (arrived.getTime() - start) * along).toISOString(), horizontalAccuracy: 6 });
				}
			}
			previous = { place, left };
		});
	}
	return { exportDate: new Date(2026, 4, 29).toISOString(), visits, points };
}

function block(lines: string[]): string[] {
	return ["```whereday", `source: ${DATA}`, ...lines, "```", ""];
}

export function sampleNote(): string {
	return [
		"Four weeks of invented visits in San Francisco. Change any block below to see what it does.", "",
		"## A week on a map", "",
		"Choose a day under the map to see where it went. Color in the small bars is time away from the main place.", "",
		"The streets come from OpenStreetMap. Remove the `tile_provider` line to use the map style in your settings.", "",
		...block(["from: 2026-05-11", "until: 2026-05-17", "tile_provider: osm"]),
		"## The same week as field notes", "",
		...block(["style: field-notes", "from: 2026-05-11", "until: 2026-05-17", "tile_provider: osm"]),
		"## One day as a strip and a dial", "",
		...block(["view: stay-strip", "date: 2026-05-14"]),
		...block(["view: day-dial", "date: 2026-05-14"]),
		"## Habits over four weeks", "",
		...block(["view: weekly-rhythm"]),
		...block(["view: return-calendar", "date: 2026-05-14", "place: Main Library"]),
		"## Use your own places", "",
		"1. Put a location export in your vault. Whereday, Google Timeline, GPX, OwnTracks and Overland files all work.",
		"2. Copy a block above into any note and point `source` at your file or folder.",
		"3. Change or remove the dates.", "",
		`When you're done, delete the \`${SAMPLE_FOLDER}\` folder.`, "",
	].join("\n");
}

/** Never overwrites: running it again opens the note that is already there. */
export async function openSample(app: App): Promise<void> {
	const { adapter } = app.vault, exists = (path: string) => adapter.exists(normalizePath(path));
	if (!await exists(SAMPLE_FOLDER)) await app.vault.createFolder(SAMPLE_FOLDER);
	if (!await exists(DATA)) await app.vault.create(DATA, JSON.stringify(sampleExport(), null, 2));
	if (!await exists(NOTE)) await app.vault.create(NOTE, sampleNote());
	await app.workspace.openLinkText(NOTE, "", true);
}
