// Minimal host boundaries; no real Obsidian lifecycle or DOM is simulated.
import { Element as HostElement } from './element';
import type { Element } from './element';
export class MarkdownRenderChild {
  constructor(public containerEl: Element) {}
  registeredEvents: unknown[] = [];
  registerDomEvent() {}
  registerEvent(ref: unknown) { this.registeredEvents.push(ref); }
}
export let pluginData: unknown = null;
export const savedData: unknown[] = [];
export const commands = new Map<string, {editorCallback?: (editor: any) => void}>();
export const processors = new Map<string, (...args: any[]) => unknown>();
export function setPluginData(data: unknown) { pluginData = data; savedData.length = 0; processors.clear(); commands.clear(); }
export const takenExtensions = new Set<string>();
export class EditableFileView {
  contentEl = new HostElement('div');
  file: unknown = null;
  app: unknown;
  constructor(leaf: { app: unknown }) { this.app = leaf.app; }
  onload() {}
  registerEvent() {}
  addChild<T extends { onload(): void }>(child: T): T { child.onload(); return child; }
  removeChild(child: { onunload(): void }) { child.onunload(); }
  async onLoadFile(file: unknown) { this.file = file; }
  async onUnloadFile() { this.file = null; }
  async onRename() {}
}
export class Plugin {
  constructor(public app: unknown, public manifest: unknown) {}
  async loadData() { return pluginData; }
  async saveData(data: unknown) { savedData.push(data); }
  registerMarkdownCodeBlockProcessor(language: string, callback: (...args: any[]) => unknown) { processors.set(language, callback); }
  addSettingTab() {}
  views = new Map<string, unknown>();
  extensions: string[] = [];
  registerView(type: string, creator: unknown) { this.views.set(type, creator); }
  registerExtensions(extensions: string[]) {
    if (extensions.some(e => takenExtensions.has(e))) throw new Error('Attempting to register an existing file extension');
    this.extensions.push(...extensions);
  }
  addCommand(command: {id: string; editorCallback?: (editor: any) => void}) { commands.set(command.id,command); }
}
export let apiVersion = '1.16.0';
export function setApiVersion(version: string) { apiVersion = version; }
export const requireApiVersion = (version: string) => Number(apiVersion.split('.')[1]) >= Number(version.split('.')[1]);
export class Notice { constructor(public message: string) {} }
export class PluginSettingTab { updates = 0; containerEl = { empty() { drawn.length = 0; } }; update() { this.updates++; } }
export const drawn: { name: string; kind?: string; value?: unknown; change?: (value: unknown) => Promise<void> }[] = [];
export class Setting {
  row = { name: '' } as (typeof drawn)[number];
  constructor(_parent: unknown) { drawn.push(this.row); }
  setName(name: string) { this.row.name = name; return this; }
  setDesc() { return this; } setHeading() { this.row.kind = 'heading'; return this; } setClass() { return this; }
  private control(kind: string, build: (control: unknown) => void) {
    const row = this.row; row.kind = kind;
    const control = { inputEl: {}, addOptions: () => control, setPlaceholder: () => control, setValue: (v: unknown) => { row.value = v; return control; }, onChange: (fn: typeof row.change) => { row.change = fn; return control; } };
    build(control); return this;
  }
  addText(build: (control: unknown) => void) { return this.control('text', build); }
  addToggle(build: (control: unknown) => void) { return this.control('toggle', build); }
  addDropdown(build: (control: unknown) => void) { return this.control('dropdown', build); }
}
export const normalizePath = (path: string) => path.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\/|\/$/g, '');
