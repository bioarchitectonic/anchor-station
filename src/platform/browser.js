// ═══════════════════════════════════════════════
// platform/browser.js — no-host fallback (previews, web build, tests)
//
// Implements the session/prefs subset over localStorage. v1.0.0 did this inline
// with a SILENT quota swallow (src:2949) and a SILENT corrupt-session swallow
// (src:3034). Here those surface as typed errors so the UI can react instead of
// quietly losing data. Host-only capabilities (asset store, native export,
// provenance file, folder picker) are intentionally absent → wrapPlatform marks
// them unsupported, so the UI can gray those controls out honestly.
// ═══════════════════════════════════════════════

import { PlatformQuotaError } from './contract.js';

export const SESSION_KEY = 'prism_anchor_session_v1'; // faithful to v1.0.0 src:2917
export const PREFS_KEY = 'prism_anchor_prefs_v1';

/**
 * @param {{storage?: Storage}} [opts] - injectable for tests (defaults to window.localStorage)
 * @returns {Partial<import('./contract.js').Platform>}
 */
export function createBrowserAdapter({ storage } = {}) {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!store) throw new Error('browser adapter: no storage (localStorage) available');

  const readJson = (key) => {
    const raw = store.getItem(key);
    if (raw == null) return null;
    try { return JSON.parse(raw); }
    catch (e) { throw new Error(`browser adapter: corrupt JSON under "${key}": ${e.message}`); }
  };
  const writeJson = (key, value) => {
    try { store.setItem(key, JSON.stringify(value)); }
    catch (e) { throw new PlatformQuotaError(e); }
  };

  const adapter = {
    label: 'browser',

    async defaultFolder() {
      return { folderPath: null, filePath: null };
    },
    async readSession() {
      return { folderPath: null, filePath: null, data: readJson(SESSION_KEY) };
    },
    async writeSession({ data } = {}) {
      writeJson(SESSION_KEY, data);
      return { folderPath: null, filePath: null };
    },
    async clearSession() {
      store.removeItem(SESSION_KEY);
    },
    async readPrefs() {
      return { data: readJson(PREFS_KEY) || {} };
    },
    async writePrefs({ data } = {}) {
      writeJson(PREFS_KEY, data);
    },
  };

  // Browser CAN confirm via the host dialog when a DOM is present.
  if (typeof globalThis.confirm === 'function') {
    adapter.confirmDisengage = async () => ({ confirmed: Boolean(globalThis.confirm('Disengage the current Anchor session?')) });
  }

  // Intentionally NOT implemented here (host-only for now; see header):
  //   chooseSession, chooseMarkdownFolder, writeAsset, copyAsset, assetUrl,
  //   exportCards, writeProvenanceSession
  // Later they can be added via File System Access API / Blob download.
  return adapter;
}
