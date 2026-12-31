// Focused controller test for native serialized folder imports and the browser
// `webkitdirectory` fallback. Uses a tiny DOM stub so it has no test dependency.
import { createApp } from '../src/ui/app.js';
import { wrapPlatform } from '../src/platform/contract.js';

let passed = 0, failed = 0;
const ok = (name, condition) => {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`); }
};

function element() {
  return {
    className: '', innerHTML: '', textContent: '', value: '', onclick: null,
    style: {}, dataset: {}, children: [],
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    appendChild(child) { this.children.push(child); return child; },
    querySelector() { return element(); },
    querySelectorAll() { return []; },
    addEventListener() {}, setAttribute() {}, focus() {}, click() {}, closest() { return null; },
  };
}

const elements = new Map();
globalThis.document = {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  },
  createElement: element,
  querySelectorAll() { return []; },
};

const serializedFiles = [
  {
    name: 'Alpha.md',
    webkitRelativePath: 'Native Vault/Alpha.md',
    text: '**Alpha**\n```\n[Alpha]\nroot body\n![[Assets/diagram.png]]\n#ROOT\n```\n',
    size: 48,
    lastModified: 1700000000000,
  },
  {
    name: 'Beta.MD',
    webkitRelativePath: 'Native Vault/Nested/Beta.MD',
    text: '**Beta**\n```\n[Beta]\nnested body\n![diagram](../Assets/diagram.png)\n#NESTED\n```\n',
    size: 50,
    lastModified: 1700000001000,
  },
];
const serializedImages = [{
  name: 'diagram.png',
  webkitRelativePath: 'Native Vault/Assets/diagram.png',
  sourcePath: '/sources/Native Vault/Assets/diagram.png',
  size: 68,
  lastModified: 1700000002000,
}];

let folderCalls = 0;
const copiedAssets = [];
const native = wrapPlatform({
  defaultFolder: async () => ({ folderPath: '/data', filePath: '/data/session.json' }),
  readSession: async () => ({ folderPath: '/data', filePath: '/data/session.json', data: null }),
  writeSession: async () => ({ folderPath: '/data', filePath: '/data/session.json' }),
  readPrefs: async () => ({ data: {} }),
  writePrefs: async () => ({}),
  copyAsset: async (args) => {
    copiedAssets.push(args);
    return { folderPath: args.folderPath, assetPath: args.assetPath, url: `asset://${args.assetPath}` };
  },
  chooseMarkdownFolder: async () => {
    folderCalls++;
    return { folderPath: '/sources/Native Vault', canceled: false, files: serializedFiles, images: serializedImages };
  },
});

console.log('\n[1] native folder records use the shared ingest path');
const app = createApp(native, { autosaveMs: 0 });
const imported = await app.requestFolderImport();
ok('native picker called', folderCalls === 1);
ok('both serialized Markdown files imported', imported.importedFiles === 2);
ok('one anchor parsed from each file', imported.importedCards === 2 && app.state.allCards.length === 2);
ok('Obsidian and relative Markdown image references auto-resolve', imported.resolvedImages === 2 && copiedAssets.length === 2);
ok('vault images copy into per-anchor managed asset paths',
  copiedAssets.every((call) => call.sourceRoot === '/sources/Native Vault'
    && call.sourcePath.endsWith('/Assets/diagram.png')
    && call.assetPath.startsWith('anchor-')));
ok('resolved attachment metadata persists on both cards',
  app.state.allCards.every((card) => card.attachments.length === 1
    && card.attachments[0].assetPath.endsWith('/diagram.png')
    && card.attachments[0].missing === false));
ok('selected root folder matches browser webkitdirectory semantics', Boolean(app.state.fileTree['Native Vault']));
ok('nested hierarchy preserved', Boolean(app.state.fileTree['Native Vault/Nested']));
ok('uppercase .MD extension removed from source label', app.state.allCards.some((card) => card.source === 'Beta'));
ok('provenance keeps browser-compatible relative paths',
  app.state.provenanceSession.source_files.map((source) => source.relative_path).join('|')
    === 'Native Vault/Alpha.md|Native Vault/Nested/Beta.MD');

const duplicate = await app.requestFolderImport();
ok('reimport deduplicates already-loaded sources', duplicate.importedFiles === 0 && app.state.allCards.length === 2);

console.log('\n[2] browser adapter keeps webkitdirectory fallback');
let fallbackClicks = 0;
const folderInput = document.getElementById('folder-input');
folderInput.value = '/previous/folder';
folderInput.click = () => { fallbackClicks++; };
const browser = wrapPlatform({
  writeSession: async () => ({ folderPath: null, filePath: null }),
});
const browserApp = createApp(browser, { autosaveMs: 0 });
const fallback = await browserApp.requestFolderImport();
ok('unsupported native picker clicks hidden folder input', fallback.fallback === true && fallbackClicks === 1);
ok('fallback clears prior value so the same folder can be selected again', folderInput.value === '');

console.log(`\n${failed === 0 ? '✅ ALL GREEN' : '❌ FAILURES'} — ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
