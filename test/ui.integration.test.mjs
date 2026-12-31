// Phase 3b verification — boots the modular app headlessly and drives it.
// Proves core + platform + ui compose into a working app on the sample session
// (test/helpers/sample.mjs), without a browser.
//
//   npm i -D jsdom   (once)
//   node test/ui.integration.test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';

import { createApp } from '../src/ui/app.js';
import { wireResizers } from '../src/ui/render.js';
import { wrapPlatform } from '../src/platform/contract.js';
import { createBrowserAdapter, SESSION_KEY } from '../src/platform/browser.js';
import { sampleSession } from './helpers/sample.mjs';

const ANCHOR = process.env.ANCHOR_STATION_DIR || join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`  ✓ ${name}${extra ? '  ' + extra : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${extra ? '  ' + extra : ''}`); }
};

function makeStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

const sessionJson = JSON.stringify(sampleSession());
const cardCount = JSON.parse(sessionJson).allCards.length;

const html = readFileSync(join(ANCHOR, 'index.html'), 'utf8');
const dom = new JSDOM(html, { runScripts: 'outside-only' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;

const platform = wrapPlatform(createBrowserAdapter({ storage: makeStorage({ [SESSION_KEY]: sessionJson }) }));
const app = createApp(platform, { autosaveMs: 0 });

console.log(`\n[boot] modular app on the sample session (${cardCount} cards)`);
await app.boot();

const $ = (id) => document.getElementById(id);
const cardEls = () => document.querySelectorAll('.acard');

console.log('\n[1] boot -> render');
ok('grid renders every card', cardEls().length === cardCount, `-> ${cardEls().length} .acard`);
ok('node-count matches', $('node-count').textContent === String(cardCount));
ok('folder tree populated', document.querySelectorAll('#folder-tree .folder-item').length > 0);
ok('tag filter rows populated (ALL + tags)', document.querySelectorAll('#filter-rows .filter-row').length >= 1);
ok('session marked loaded', $('session-loader').classList.contains('session-loaded'));
ok('file-meta shows anchor count', $('file-meta').innerHTML.includes(String(cardCount)));

console.log('\n[2] folder filter');
const folderKey = Object.keys(app.state.fileTree)[0];
const folderTotal = app.state.allCards.filter(c => c.folder === folderKey).length;
app.selectFolder(folderKey);
ok('folder filter reduces grid to that folder', cardEls().length === folderTotal && app.state.filtered.every(c => c.folder === folderKey), `-> "${folderKey}" : ${cardEls().length}`);
ok('node-count updates with filter', $('node-count').textContent === String(folderTotal));
app.selectTag('ALL');
ok('back to ALL restores full grid', cardEls().length === cardCount);

console.log('\n[3] tag + search filters');
const tag = app.state.allCards.find(c => (c.tags || []).length)?.tags[0];
if (tag) {
  app.toggleChip(tag);
  ok('tag filter keeps only matching cards', app.state.filtered.length > 0 && app.state.filtered.every(c => c.tags.includes(tag)) && cardEls().length === app.state.filtered.length, `-> #${tag}`);
  app.toggleChip(tag);
} else { ok('tag filter (no tags -> skipped)', true); }

const term = (app.state.allCards[0].title.split(/\s+/)[0] || 'a');
app.onSearchInput(term);
ok('search reduces + grid reflects it', cardEls().length === app.state.filtered.length && app.state.filtered.every(c => `${c.title}\n${c.content}\n${c.source}`.toLowerCase().includes(term.toLowerCase())), `-> "${term}" : ${cardEls().length}`);
app.onSearchClear();
ok('clearing search restores full grid', cardEls().length === cardCount);

console.log('\n[4] select card -> detail');
app.selectCard(0);
const first = app.state.filtered[0];
ok('detail SOURCE populated', $('rp-src').textContent === first.source);
ok('detail RAW shows content', $('rp-raw').textContent === first.content);
ok('detail CHARS numeric', $('rp-chars').textContent === String(first.content.length));
ok('selected card marked in DOM', cardEls()[0].classList.contains('selected'));

console.log('\n[5] columns + flag view');
app.setCols(1);
ok('setCols(1) updates grid template', $('card-grid').style.gridTemplateColumns === 'repeat(1, 1fr)');
app.setCols(2);

app.state.allCards.forEach(c => { c.flagged = false; }); // start from a known flag state
app.state.allCards[0].flagged = true;
app.state.allCards[5].flagged = true;
app.toggleFlagView();
ok('flag view shows only flagged', app.state.flagView && cardEls().length === 2 && app.state.filtered.every(c => c.flagged));
app.toggleFlagView();
ok('leaving flag view restores grid', cardEls().length === cardCount);

console.log('\n[6] persistence (autosave -> platform -> reload)');
await app.saveSessionNow();
const payload = { savedAt: new Date().toISOString(), allCards: app.state.allCards, fileTree: app.state.fileTree, collapsedFolders: app.state.collapsedFolders, cardOrder: app.state.savedCardOrder, tagColorOffset: app.state.tagColorOffset, manualTagColors: app.state.manualTagColors };
const app2 = createApp(wrapPlatform(createBrowserAdapter({ storage: makeStorage({ [SESSION_KEY]: JSON.stringify(payload) }) })), { autosaveMs: 0 });
await app2.boot();
ok('a second app instance reloads the same card count', app2.state.allCards.length === cardCount);

// ── 7. inline edit persists (3b-2) ───────────────────────────────────────────
console.log('\n[7] inline edit -> content/title/tags persist');
globalThis.confirm = () => true;
if (globalThis.window) globalThis.window.confirm = () => true;
const editIdx = 0;
const editId = app.state.allCards[editIdx].id;
app.requestInlineEdit({ preventDefault() {}, stopPropagation() {} }, editIdx);
const ceContent = document.getElementById(`inline-edit-content-${editId}`);
const ceTitle = document.getElementById(`inline-edit-title-${editId}`);
ok('inline-edit DOM rendered for the card', Boolean(ceContent) && Boolean(ceTitle));
// jsdom doesn't implement innerText; define it for editableText's read path
const defineText = (el, t) => Object.defineProperty(el, 'innerText', { value: t, configurable: true });
defineText(ceContent, '[Edited Anchor]\nfresh body text\n#EDITTAG');
defineText(ceTitle, 'Edited Anchor');
app.saveInlineEdit(null, editIdx);
const edited = app.state.allCards[editIdx];
ok('edited content saved', edited.content.includes('fresh body text'));
ok('tags re-derived from edited content', edited.tags.includes('EDITTAG'));
ok('exits editing mode after save', app.state.inlineEditingCardId === null);

// ── 8. drag reorder updates allCards + cardOrder (3b-2) ───────────────────────
console.log('\n[8] drag reorder -> order persists');
const beforeOrder = app.state.filtered.map(c => c.id);
app.moveVisibleCard(beforeOrder[3], beforeOrder[0]); // move 4th card onto the 1st slot
const afterOrder = app.state.filtered.map(c => c.id);
ok('moved card now occupies the target slot', afterOrder[0] === beforeOrder[3]);
ok('savedCardOrder reflects the new order', app.state.savedCardOrder[0] === beforeOrder[3]);
ok('no cards lost in reorder', app.state.allCards.length === cardCount);

// ── 9. flag toggle handler (3b-2) ────────────────────────────────────────────
console.log('\n[9] toggleCardFlag handler');
const flagIdx = 2;
const wasFlagged = Boolean(app.state.allCards[flagIdx].flagged);
app.toggleCardFlag({ stopPropagation() {} }, flagIdx);
ok('flag flips on the targeted card', Boolean(app.state.allCards[flagIdx].flagged) === !wasFlagged);

// ── 10. manual tag color (3b-2) ──────────────────────────────────────────────
console.log('\n[10] setManualTagColor / clearManualTagColor');
const colorTag = app.state.allCards.find(c => (c.tags || []).length)?.tags[0];
if (colorTag) {
  app.setManualTagColor(colorTag, '#6fe0a6');
  ok('manual color recorded', Object.values(app.state.manualTagColors).includes('#6fe0a6'));
  app.clearManualTagColor(colorTag);
  ok('manual color cleared', !Object.values(app.state.manualTagColors).includes('#6fe0a6'));
} else { ok('tag color (no tags -> skipped)', true); ok('tag color clear (skipped)', true); }

// ── 11. delete card + delete file (3b-2) ─────────────────────────────────────
console.log('\n[11] deleteCard / deleteFile');
const preDelete = app.state.allCards.length;
app.deleteCard({ stopPropagation() {} }, 0);
ok('deleteCard removes exactly one card', app.state.allCards.length === preDelete - 1);
const victim = app.state.allCards[0];
const victimCount = app.state.allCards.filter(c => c.folder === victim.folder && c.source === victim.source).length;
const preFile = app.state.allCards.length;
app.deleteFile({ stopPropagation() {} }, victim.folder, victim.source);
ok("deleteFile removes all of that file's cards", app.state.allCards.length === preFile - victimCount);
ok('deleted file gone from fileTree', !app.state.fileTree[victim.folder]?.files?.[victim.source]);

// ── 12. host-only handlers via a capable mock platform (3b-2) ─────────────────
console.log('\n[12] export / provenance / session-chooser wiring (mock host)');
let exportedCards = null;
let provenanceWritten = null;
const hostAdapter = {
  defaultFolder: async () => ({ folderPath: '/data', filePath: '/data/s.json' }),
  readSession: async () => ({ folderPath: '/data', filePath: '/data/s.json', data: JSON.parse(sessionJson) }),
  writeSession: async () => ({ folderPath: '/data', filePath: '/data/s.json' }),
  readPrefs: async () => ({ data: {} }),
  writePrefs: async () => ({}),
  exportCards: async ({ cards }) => { exportedCards = cards; return { folderPath: '/exp/Prism Anchor Export', exportedCount: cards.length }; },
  writeProvenanceSession: async ({ data }) => { provenanceWritten = data; return { folderPath: '/data' }; },
  chooseSession: async () => ({ folderPath: '/data', filePath: '/data/picked.json', fileName: 'picked.json', data: JSON.parse(sessionJson) }),
  confirmDisengage: async () => ({ confirmed: true }),
};
const hostApp = createApp(wrapPlatform(hostAdapter, { label: 'mock-host' }), { autosaveMs: 0 });
await hostApp.boot();
ok('mock-host app boots the session', hostApp.state.allCards.length === cardCount);

await hostApp.exportAnchorCards();
ok('exportAnchorCards sends all cards to the platform', Array.isArray(exportedCards) && exportedCards.length === hostApp.state.allCards.length);
ok('lastAnchorExportPath recorded from result', hostApp.state.lastAnchorExportPath === '/exp/Prism Anchor Export');

hostApp.state.provenanceSession = { started_at: new Date(Date.now() - 60000).toISOString(), initial_node_count: 0, source_files: [{ word_count: 100 }], finalized_at: null };
await hostApp.finalizeAnchorProvenance();
ok('finalizeAnchorProvenance writes a finalized payload', Boolean(provenanceWritten) && provenanceWritten.nodes_finalized === hostApp.state.allCards.length && Boolean(provenanceWritten.finalized_at));

await hostApp.chooseAnchorSession();
ok('chooseAnchorSession loads the picked session', hostApp.state.allCards.length === cardCount);

// ── 13. draggable panel resizers (restored regression) ───────────────────────
console.log('\n[13] panel borders are drag-resizable');
wireResizers(document);
const lresizer = $('lresizer');
const lpanel = $('lpanel');
ok('resizer + panel exist in the shell', Boolean(lresizer) && Boolean(lpanel));
lresizer.dispatchEvent(new dom.window.MouseEvent('mousedown', { clientX: 200, bubbles: true }));
document.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 500, bubbles: true }));
document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
ok('drag sets an explicit left-panel width', /^\d+px$/.test(lpanel.style.width));
const lw = parseInt(lpanel.style.width, 10);
ok('left width clamped to [140,480]', lw >= 140 && lw <= 480, `-> ${lpanel.style.width}`);
const rresizer = $('rresizer');
const rpanel = $('rpanel');
rresizer.dispatchEvent(new dom.window.MouseEvent('mousedown', { clientX: 500, bubbles: true }));
document.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 200, bubbles: true }));
document.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true }));
ok('right panel also resizes + clamps [160,480]', /^\d+px$/.test(rpanel.style.width) && parseInt(rpanel.style.width, 10) >= 160 && parseInt(rpanel.style.width, 10) <= 480, `-> ${rpanel.style.width}`);
// double-click the handle snaps the panel back to its CSS default (clears inline width)
lresizer.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
ok('dbl-click resets left panel to default (inline width cleared)', lpanel.style.width === '');
rresizer.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }));
ok('dbl-click resets right panel to default', rpanel.style.width === '');

// ── 14. CLEAR and file removal ask first ─────────────────────────────────────
console.log('\n[14] CLEAR and file removal ask first');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const askApp = createApp(wrapPlatform(createBrowserAdapter({ storage: makeStorage({ [SESSION_KEY]: sessionJson }) })), { autosaveMs: 0 });
await askApp.boot();
const asked = [];
globalThis.confirm = (message) => { asked.push(message); return false; };
await askApp.clearAnchorStation();
ok('CLEAR declined keeps every anchor', askApp.state.allCards.length === cardCount && asked.length === 1);
const askFolder = Object.keys(askApp.state.fileTree)[0];
const askFile = Object.keys(askApp.state.fileTree[askFolder].files)[0];
askApp.deleteFile({ stopPropagation() {} }, askFolder, askFile);
ok('file removal declined keeps the file', askApp.state.allCards.length === cardCount && asked.length === 2 && asked[1].includes(askFile));
globalThis.confirm = () => true;
askApp.deleteFile({ stopPropagation() {} }, askFolder, askFile);
ok('file removal confirmed removes its anchors', askApp.state.allCards.length < cardCount && !askApp.state.allCards.some((c) => c.folder === askFolder && c.source === askFile));
await askApp.clearAnchorStation();
ok('CLEAR confirmed empties the session', askApp.state.allCards.length === 0);
globalThis.confirm = (message) => { asked.push(message); return false; };
await askApp.clearAnchorStation();
ok('CLEAR asks even with nothing on screen, because it also removes the file', asked.length === 3);
globalThis.confirm = () => true;
await tick();

// ── 15. start-up says when the last session is missing or unreadable ─────────
console.log('\n[15] start-up says when the last session is missing or unreadable');
const lostApp = createApp(wrapPlatform({ ...hostAdapter, readPrefs: async () => ({ data: { missingSessionFilePath: '/gone/main.json' } }) }), { autosaveMs: 0 });
await lostApp.boot();
ok('the default session loads with a notice in front', lostApp.state.allCards.length === cardCount && $('rst-msg').textContent.startsWith('LAST SESSION NOT FOUND'));
await tick();
ok('the notice stays in front of the sync message', $('rst-msg').textContent.startsWith('LAST SESSION NOT FOUND · LOCAL FILE SYNCED'));
await lostApp.chooseAnchorSession();
await tick();
ok('picking a session ends the notice', !$('rst-msg').textContent.includes('NOT FOUND'));

const brokenApp = createApp(wrapPlatform({ ...hostAdapter, readSession: async () => { throw new Error('Unexpected token'); } }), { autosaveMs: 0 });
await brokenApp.boot();
await tick();
ok('an unreadable session file shows an error, not "ready"', $('rst-msg').textContent.startsWith('SESSION LOAD ERROR') && brokenApp.state.allCards.length === 0);

const recordApp = createApp(wrapPlatform({ ...hostAdapter, readSession: async () => ({ folderPath: '/data', filePath: '/data/s.json', data: { ...JSON.parse(sessionJson), provenanceSession: { session_id: 'anchor_kept', source_files: [], finalized_at: null } } }) }), { autosaveMs: 0 });
await recordApp.boot();
ok('an open provenance record comes back with the session', recordApp.state.provenanceSession?.session_id === 'anchor_kept');
await tick();

console.log(`\n${failed === 0 ? '✅ ALL GREEN' : '❌ FAILURES'} — ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
