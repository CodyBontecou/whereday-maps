import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App } from 'obsidian';
import { DEFAULT_SETTINGS, IsoMeSettingTab, IsoMeSettings } from '../src/settings';
import * as hostModule from 'obsidian';

const host = hostModule as unknown as typeof import('./host/obsidian');
function tab(settings: Partial<IsoMeSettings> = {}) {
  const plugin = { settings: { ...DEFAULT_SETTINGS, ...settings }, saves: 0, async saveSettings() { plugin.saves++; } };
  return { plugin, tab: new IsoMeSettingTab({} as App, plugin as never) };
}

test('every setting is offered to Obsidian settings search exactly once', () => {
  const keys = tab().tab.getSettingDefinitions().flatMap(group => group.items.map(item => item.control.key as string));
  const notShown = ['defaultCenter', 'cartoMigrated', 'accentMigrated'];
  assert.deepEqual([...keys].sort(), Object.keys(DEFAULT_SETTINGS).filter(key => !notShown.includes(key)).sort());
});

test('changing the provider saves it, shows the custom fields and redraws the declarative tab', async () => {
  const { tab: t, plugin } = tab({ tileProvider: 'osm' });
  const url = () => t.getSettingDefinitions()[0].items.find(item => item.control.key === 'tileUrl')!.visible as () => boolean;
  assert.equal(url()(), false);
  await t.setControlValue('tileProvider', 'custom');
  assert.equal(plugin.settings.tileProvider, 'custom'); assert.equal(plugin.saves, 1); assert.equal(url()(), true);
  assert.equal((t as unknown as { updates: number }).updates, 1);
  await t.setControlValue('defaultHeight', -5); assert.equal(plugin.settings.defaultHeight, 1);
});

test('Obsidian 1.12 draws the same settings itself', async () => {
  host.setApiVersion('1.12.0');
  try {
    const { tab: t, plugin } = tab({ tileProvider: 'osm' }); t.display();
    const names = () => host.drawn.map(row => row.name);
    assert.ok(names().includes('Map defaults')); assert.ok(!names().includes('Tile layer URL'));
    assert.equal(host.drawn.find(row => row.name === 'Default map height')!.value, '400');
    await host.drawn.find(row => row.name === 'Tile provider')!.change!('custom');
    assert.ok(names().includes('Tile layer URL'));
    await host.drawn.find(row => row.name === 'Show routes by default')!.change!(false);
    assert.equal(plugin.settings.showRoutesByDefault, false);
  } finally { host.setApiVersion('1.16.0'); }
});
