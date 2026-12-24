import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App, PluginManifest, TFile, WorkspaceLeaf } from 'obsidian';
import { DATA_FILE_EXTENSIONS, DATA_FILE_VIEW, DataFileView, MAX_TEXT } from '../src/data-file-view';
import WheredayPlugin from '../src/main';
import { DEFAULT_SETTINGS } from '../src/settings';
import type { Element } from './host/element';
import { maps } from './host/leaflet';
import { setPluginData, takenExtensions } from './host/obsidian';

const settle = async () => { for (let i = 0; i < 5; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
const EXPORT = JSON.stringify({ visits: [{ latitude: 10, longitude: 20, arrivedAt: '2026-05-04T08:00:00Z' }] });

function view(files: Record<string, string>, settings = DEFAULT_SETTINGS) {
  const read = async (path: string) => { if (!(path in files)) throw new Error('missing'); return files[path]; };
  const app = { vault: { on() {}, adapter: { read, stat: async (p: string) => p in files ? { type: 'file' } : null }, cachedRead: (file: { path: string }) => read(file.path) } } as unknown as App;
  const it = new DataFileView({ app } as unknown as WorkspaceLeaf, () => settings);
  const all = () => (it.contentEl as unknown as Element).all();
  return {
    it, open: async (path: string) => { await it.onLoadFile({ path } as TFile); await settle(); },
    text: () => all().find(e => e.tag === 'pre')?.textContent,
    button: () => all().find(e => ['Show text', 'Show map'].includes(e.textContent)),
    says: (pattern: RegExp) => all().some(e => pattern.test(e.textContent)),
  };
}

async function loaded(data: object) {
  setPluginData(data);
  let ready = () => {};
  const app = { workspace: { onLayoutReady(callback: () => void) { ready = callback; } } } as unknown as App;
  const plugin = new WheredayPlugin(app, { id: 'iso-me-maps' } as PluginManifest);
  await plugin.onload();
  return { plugin, host: plugin as unknown as { views: Map<string, unknown>; extensions: string[] }, ready: () => ready() };
}

test('data files are listed once other plugins have loaded, and theirs are left alone', async () => {
  const { host, ready } = await loaded({});
  assert.ok(host.views.has(DATA_FILE_VIEW));
  assert.deepEqual(host.extensions, []);
  takenExtensions.add('csv');
  try { ready(); } finally { takenExtensions.clear(); }
  assert.deepEqual(host.extensions, DATA_FILE_EXTENSIONS.filter(e => e !== 'csv'));
});

test('the setting keeps data files hidden, and turning it on lists them once', async () => {
  const { plugin, host, ready } = await loaded({ showDataFiles: false });
  ready();
  assert.deepEqual(host.extensions, []);
  plugin.settings.showDataFiles = true;
  plugin.showDataFiles(); plugin.showDataFiles();
  assert.deepEqual(host.extensions, DATA_FILE_EXTENSIONS);
});

test('a location export opens as a map, whatever the exports folder, and switches to its text and back', async () => {
  maps.length = 0;
  const v = view({ 'day.json': EXPORT }, { ...DEFAULT_SETTINGS, exportsFolder: 'exports' });
  await v.open('day.json');
  assert.equal(maps.length, 1); assert.equal(v.text(), undefined);
  v.button()!.dispatch('click'); await settle();
  assert.equal(v.text(), EXPORT); assert.equal(maps[0].removed, true);
  v.button()!.dispatch('click'); await settle();
  assert.equal(maps.length, 2); assert.equal(v.text(), undefined);
});

test('any other file opens as text without an error or a map button', async () => {
  maps.length = 0;
  const files = { 'a.json': '{"colour":"teal"}', 'broken.json': '{"visits":', 'empty.json': '{"visits":[]}', 'list.csv': 'a,b\n1,2' };
  const v = view(files);
  for (const [path, raw] of Object.entries(files)) {
    await v.open(path);
    assert.equal(v.text(), raw, path); assert.equal(v.button(), undefined, path);
  }
  assert.equal(maps.length, 0);
});

test('a huge file shows its start and says so', async () => {
  const v = view({ 'big.json': JSON.stringify('x'.repeat(MAX_TEXT * 2)) });
  await v.open('big.json');
  assert.equal(v.text()!.length, MAX_TEXT);
  assert.ok(v.says(/first 200,000 of 400,002 characters/));
});

test('closing the file before it is read leaves nothing behind', async () => {
  maps.length = 0;
  const v = view({ 'day.json': EXPORT }), file = { path: 'day.json' } as TFile;
  const opening = v.it.onLoadFile(file);
  await v.it.onUnloadFile(file); await opening; await settle();
  assert.equal(maps.length, 0); assert.equal(v.text(), undefined);
});
