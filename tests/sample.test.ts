import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App, PluginManifest } from 'obsidian';
import WheredayPlugin from '../src/main';
import { loadExports } from '../src/data-loader';
import { parseBlockConfig } from '../src/parser';
import { openSample, sampleExport, sampleNote } from '../src/sample';
import { commands, setPluginData } from './host/obsidian';

function vault() {
  const files = new Map<string, string>(), folders = new Set<string>(), opened: string[] = [];
  const app = { vault: {
    adapter: { exists: async (p: string) => files.has(p) || folders.has(p), read: async (p: string) => { if (!files.has(p)) throw new Error('missing'); return files.get(p)!; }, stat: async (p: string) => files.has(p) ? { type: 'file' } : null },
    createFolder: async (p: string) => { folders.add(p); },
    create: async (p: string, raw: string) => { if (files.has(p)) throw new Error('exists'); files.set(p, raw); },
  }, workspace: { onLayoutReady() {}, openLinkText: async (p: string) => { opened.push(p); } } } as unknown as App;
  return { app, files, opened };
}

test('the sample command writes a note whose every block loads, and never overwrites', async () => {
  const { app, files, opened } = vault();
  setPluginData(null);
  await new WheredayPlugin(app, { id: 'iso-me-maps' } as PluginManifest).onload();
  assert.ok(commands.has('create-sample-note'));
  await openSample(app);
  const blocks = [...files.get('Whereday sample/Whereday sample.md')!.matchAll(/```whereday\n([\s\S]*?)```/g)].map(m => parseBlockConfig(m[1]));
  assert.equal(blocks.length, 6);
  for (const cfg of blocks) {
    const d = await loadExports(app, [cfg.source!], { exportsFolder: 'exports' });
    assert.ok(d.visits!.length > 100); assert.ok(d.points!.length > 1000);
  }
  files.set('Whereday sample/Whereday sample.md', 'my edits');
  await openSample(app);
  assert.equal(files.get('Whereday sample/Whereday sample.md'), 'my edits'); assert.equal(opened.length, 2);
});

test('sample visits are in order, never overlap, and follow local clock time', () => {
  const visits = sampleExport().visits!;
  visits.forEach((v, i) => {
    assert.ok(Date.parse(v.departedAt!) > Date.parse(v.arrivedAt));
    if (i) assert.ok(Date.parse(v.arrivedAt) > Date.parse(visits[i - 1].departedAt!), `${i}`);
  });
  assert.ok(visits.filter(v => v.locationName === 'Corner Cafe').every(v => new Date(v.arrivedAt).getHours() === 8));
  assert.ok(sampleNote().includes('tile_provider: osm'));
});
