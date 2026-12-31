// Phase 2 verification — the platform seam, proven without a real backend.
//   node test/platform.test.mjs
import { createPlatform, wrapPlatform, pywebviewReady, PLATFORM_METHODS, PlatformUnsupportedError, PlatformQuotaError } from '../src/platform/contract.js';
import { createHostBridgeAdapter } from '../src/platform/passthrough.js';
import { createPywebviewAdapter } from '../src/platform/passthrough.js';
import { createBrowserAdapter } from '../src/platform/browser.js';
import { buildSessionPayload } from '../src/core/session.js';

let passed = 0, failed = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`  ✓ ${name}${extra ? '  ' + extra : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${extra ? '  ' + extra : ''}`); }
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// fake localStorage (Map-backed)
function makeStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
    _map: m,
  };
}

// representative arg per method (mirrors v1.0.0 call sites)
const SAMPLE_ARGS = {
  defaultFolder: undefined,
  readSession: { folderPath: '/v', filePath: '/v/s.json' },
  writeSession: { folderPath: '/v', filePath: '/v/s.json', data: { allCards: [] } },
  clearSession: { folderPath: '/v', filePath: '/v/s.json' },
  chooseSession: undefined,
  chooseMarkdownFolder: undefined,
  readPrefs: undefined,
  writePrefs: { data: { lastSessionFilePath: '/v/s.json' } },
  writeAsset: { folderPath: '/v', assetPath: 'anchor-x/p.png', fileName: 'p.png', dataUrl: 'data:,' },
  copyAsset: { sourceRoot: '/vault', sourcePath: '/vault/p.png', folderPath: '/v', assetPath: 'anchor-x/p.png', fileName: 'p.png' },
  assetUrl: { folderPath: '/v', assetPath: 'anchor-x/p.png' },
  exportCards: { cards: [{ id: 'anchor-x' }] },
  writeProvenanceSession: { folderPath: '/v', data: { session_id: 'anchor_x' } },
  confirmDisengage: undefined,
};

// ── 1. host-bridge passthrough (1:1) ────────────────────────────────────────
console.log('\n[1] hostBridge — 1:1 passthrough to window.prismAnchor');
const calls = [];
const fullHost = {};
for (const m of PLATFORM_METHODS) fullHost[m] = (arg) => { calls.push({ m, arg }); return { ok: m, echo: arg }; };

const host = wrapPlatform(createHostBridgeAdapter(fullHost), { label: 'host-bridge' });
ok(`all ${PLATFORM_METHODS.length} capabilities present`, PLATFORM_METHODS.every(m => host.supports(m)));
let allEcho = true, allArg = true;
for (const m of PLATFORM_METHODS) {
  const r = await host[m](SAMPLE_ARGS[m]);
  if (r.ok !== m) allEcho = false;
  if (!eq(r.echo, SAMPLE_ARGS[m])) allArg = false;
}
ok('every method routes to the matching host method', allEcho);
ok('args pass through untouched', allArg);
ok(`exactly ${PLATFORM_METHODS.length} host calls recorded`, calls.length === PLATFORM_METHODS.length);

// ── 2. capability detection + typed unsupported ─────────────────────────────
console.log('\n[2] partial host → unsupported methods throw (no silent REQUIRES ELECTRON)');
const partialHost = { readSession: async () => ({ data: null }), writeSession: async () => ({}) };
const partial = wrapPlatform(createHostBridgeAdapter(partialHost), { label: 'host-bridge' });
ok('supports(writeSession) true', partial.supports('writeSession'));
ok('supports(exportCards) false', !partial.supports('exportCards'));
let threwTyped = false;
try { await partial.exportCards({ cards: [] }); } catch (e) { threwTyped = e instanceof PlatformUnsupportedError && e.method === 'exportCards'; }
ok('calling unsupported throws PlatformUnsupportedError', threwTyped);

// ── 3. browser adapter — real session round-trip via localStorage ───────────
console.log('\n[3] browser adapter — session/prefs round-trip (fake localStorage)');
const storage = makeStorage();
const browser = wrapPlatform(createBrowserAdapter({ storage }), { label: 'browser' });
const payload = buildSessionPayload({ allCards: [{ id: 'anchor-1', title: 'T', content: '[T]\nx', tags: [], attachments: [] }], savedCardOrder: ['anchor-1'] });

await browser.writeSession({ data: payload });
const read = await browser.readSession();
ok('readSession returns the written payload', eq(read.data, payload));
await browser.writePrefs({ data: { lastSessionFilePath: '/x' } });
ok('prefs round-trip', (await browser.readPrefs()).data.lastSessionFilePath === '/x');
await browser.clearSession();
ok('clearSession empties the slot', (await browser.readSession()).data === null);
ok('host-only caps absent in browser', ['chooseSession', 'chooseMarkdownFolder', 'writeAsset', 'copyAsset', 'assetUrl', 'exportCards', 'writeProvenanceSession'].every(m => !browser.supports(m)));

// ── 4. quota surfaces (no silent data loss) ─────────────────────────────────
console.log('\n[4] quota → PlatformQuotaError (vs v1.0.0 silent swallow)');
const fullStorage = { getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); }, removeItem: () => {} };
const tight = wrapPlatform(createBrowserAdapter({ storage: fullStorage }));
let quota = false;
try { await tight.writeSession({ data: payload }); } catch (e) { quota = e instanceof PlatformQuotaError; }
ok('writeSession throws PlatformQuotaError on quota', quota);

// ── 5. createPlatform environment detection (exercises dynamic import) ───────
console.log('\n[5] createPlatform — env detection');
const pHost = await createPlatform({ host: fullHost });
ok('host present → host-bridge', pHost.label === 'host-bridge');
const apiCalls = [];
const fakeApi = {};
for (const m of PLATFORM_METHODS) fakeApi[m] = (arg) => { apiCalls.push({ m, arg }); return { ok: m }; };
const pPy = await createPlatform({ pywebviewApi: fakeApi });
ok('pywebview api present → pywebview', pPy.label === 'pywebview');
const pBrowser = await createPlatform({ storage: makeStorage(), force: 'browser' });
ok('force browser → browser', pBrowser.label === 'browser');

// ── 6. pywebview passthrough + arg defaulting ───────────────────────────────
console.log('\n[6] pywebview adapter — passthrough + {} arg defaulting');
const py = wrapPlatform(createPywebviewAdapter(fakeApi));
await py.defaultFolder();
ok('undefined arg becomes {} for Python side', eq(apiCalls[apiCalls.length - 1].arg, {}));
const r = await py.writeSession(SAMPLE_ARGS.writeSession);
ok('pywebview routes correctly', r.ok === 'writeSession');

// ── 7. pywebviewReady — the bridge arrives empty and is filled in later ─────
console.log('\n[7] pywebviewReady — wait for the late bridge');
const win = new EventTarget();
win.pywebview = { api: {} };                                  // what pywebview injects first
ok('empty bridge binds nothing (the "REQUIRES HOST" bug)',
  !(await createPlatform({ pywebviewApi: win.pywebview.api })).supports('chooseSession'));
let ready = false;
const waiting = pywebviewReady(win).then(() => { ready = true; });
await new Promise((res) => setTimeout(res, 0));
ok('keeps waiting while the bridge is empty', ready === false);
Object.assign(win.pywebview.api, fakeApi);                    // pywebview fills it in…
win.dispatchEvent(new Event('pywebviewready'));               // …then fires the event
await waiting;
const pReady = await createPlatform({ pywebviewApi: win.pywebview.api });
ok('after ready → all 14 methods bind', PLATFORM_METHODS.every((m) => pReady.supports(m)));
await pywebviewReady(win);
ok('resolves at once when the bridge is already filled', true);

console.log(`\n${failed === 0 ? '✅ ALL GREEN' : '❌ FAILURES'} — ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
