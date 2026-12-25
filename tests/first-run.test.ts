import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App, PluginManifest } from 'obsidian';
import WheredayPlugin from '../src/main';
import { DEFAULT_SETTINGS, getProvider, resolveTileLayer, TILE_PROVIDERS } from '../src/settings';
import { addBasemap } from '../src/render/basemap';
import type { Map } from 'leaflet';
import { tileRequests } from './host/leaflet';
import { savedData, setPluginData } from './host/obsidian';

const plugin = () => new WheredayPlugin({ workspace: { onLayoutReady() {} } } as unknown as App, { id: 'iso-me-maps' } as PluginManifest);

test('fresh installs load OpenStreetMap streets, and save that choice', async () => {
  for (const data of [null, {}]) {
    setPluginData(data);
    const instance = plugin();
    await instance.loadSettings();
    assert.equal(instance.settings.tileProvider, 'osm');
    const config = resolveTileLayer(instance.settings);
    assert.equal(config.enabled, true);
    assert.equal(config.url, getProvider('osm').url);
    assert.match(config.attribution, /OpenStreetMap/);
    assert.equal(resolveTileLayer(instance.settings, { tile_provider: 'none' }).enabled, false);
  }
  assert.equal(DEFAULT_SETTINGS.tileProvider, 'osm');
});

test('updating never turns tiles on: None, unnamed and URL-less custom installs make no tile requests', async () => {
  for (const data of [{ tileProvider: 'none', tileUrl: '' }, { tileProvider: 'none' }, { exportsFolder: 'exports' }, { tileProvider: 'custom' }, { tileUrl: '' }]) {
    setPluginData(data);
    const instance = plugin();
    await instance.loadSettings();
    assert.notEqual(instance.settings.tileProvider, 'osm');
    tileRequests.length = 0;
    const config = resolveTileLayer(instance.settings);
    assert.equal(config.enabled, false);
    addBasemap({} as Map, config);
    assert.equal(tileRequests.length, 0);
  }
});

test('all explicitly saved presets and URLs survive new local-only defaults', async () => {
  for (const preset of TILE_PROVIDERS.filter(p => p.id !== 'custom' && !p.id.startsWith('carto-'))) {
    setPluginData({ tileProvider: preset.id, tileUrl: preset.url, tileAttribution: preset.attribution, exportsFolder: 'exports' });
    const instance = plugin();
    await instance.loadSettings();
    assert.equal(instance.settings.tileProvider, preset.id);
    assert.equal(instance.settings.tileUrl, preset.url);
    assert.equal(instance.settings.tileAttribution, preset.attribution);
    assert.equal(instance.settings.exportsFolder, 'exports');
  }
});

test('a saved online preset without URL receives that preset rather than the empty default', async () => {
  setPluginData({ tileProvider: 'esri-world-imagery' });
  const instance = plugin();
  await instance.loadSettings();
  assert.equal(instance.settings.tileUrl, getProvider('esri-world-imagery').url);
  assert.equal(resolveTileLayer(instance.settings).enabled, true);
});

test('keyless Carto installs, with or without a saved provider or URL, move to OpenStreetMap', async () => {
  const osm = getProvider('osm');
  for (const id of ['carto-voyager', 'carto-positron', 'carto-dark-matter'] as const) {
    const carto = getProvider(id);
    for (const data of [{ tileProvider: id, tileUrl: carto.url, tileAttribution: carto.attribution }, { tileUrl: carto.url, tileAttribution: carto.attribution }, { tileProvider: id }]) {
      setPluginData({ ...data, exportsFolder: 'exports' });
      const instance = plugin();
      await instance.loadSettings();
      assert.equal(instance.settings.tileProvider, 'osm');
      assert.equal(instance.settings.tileUrl, osm.url);
      assert.equal(instance.settings.tileAttribution, osm.attribution);
      assert.equal(instance.settings.exportsFolder, 'exports');
      assert.equal((savedData[savedData.length - 1] as typeof instance.settings).cartoMigrated, true);
    }
  }
});

test('the Carto switch runs once and never touches a keyed custom URL', async () => {
  const carto = getProvider('carto-positron');
  setPluginData({ tileProvider: carto.id, tileUrl: carto.url, tileAttribution: carto.attribution, cartoMigrated: true });
  const chosen = plugin();
  await chosen.loadSettings();
  assert.equal(chosen.settings.tileProvider, 'carto-positron');
  const keyed = `${carto.url}?api_key=synthetic`;
  for (const tileProvider of ['custom', undefined, 'carto-positron']) {
    setPluginData({ tileProvider, tileUrl: keyed });
    const custom = plugin();
    await custom.loadSettings();
    assert.equal(custom.settings.tileUrl, keyed);
    assert.notEqual(custom.settings.tileProvider, 'osm');
  }
});

test('empty custom configuration stays tile-free, while explicit custom URL overrides work', () => {
  assert.equal(resolveTileLayer({ ...DEFAULT_SETTINGS, tileProvider: 'custom', tileUrl: '' }).enabled, false);
  const config = resolveTileLayer(DEFAULT_SETTINGS, { tile_provider: 'custom', tile_url: 'https://example.invalid/{z}/{x}/{y}', tile_attribution: 'Synthetic provider' });
  assert.equal(config.enabled, true);
  assert.equal(config.url, 'https://example.invalid/{z}/{x}/{y}');
});
