// ═══════════════════════════════════════════════
// platform/contract.js — the formal frontend↔backend seam
//
// In v1.0.0 the backend was the implicit `window.prismAnchor` object, called
// ad-hoc behind `if (window.prismAnchor?.x)` guards scattered across the file.
// This module makes that seam explicit and typed. Every wrapper (Electron host,
// pywebview/Python, Tauri, plain browser) implements THIS interface; choosing a
// wrapper later = picking one adapter, no renderer changes.
//
// Method arg/return shapes are transcribed 1:1 from the v1.0.0 call sites
// (line refs in the typedef below) so this is a faithful drop-in.
// ═══════════════════════════════════════════════

/** @typedef {Object} FolderRef    @property {?string} folderPath @property {?string} [filePath] */
/** @typedef {Object} SessionData  @property {string} savedAt @property {Array<Object>} allCards @property {Object} fileTree @property {Object} collapsedFolders @property {string[]} cardOrder @property {number} tagColorOffset @property {Object} manualTagColors */

/**
 * The 14-method backend contract. Every method is async.
 * @typedef {Object} Platform
 * @property {() => Promise<FolderRef>} defaultFolder                                              // src:3015 → {folderPath, filePath}
 * @property {(a:{folderPath:?string,filePath:?string}) => Promise<{folderPath:?string,filePath:?string,data:?SessionData}>} readSession   // src:3024
 * @property {(a:{folderPath:?string,filePath:?string,data:SessionData}) => Promise<{folderPath:?string,filePath:?string}>} writeSession   // src:2936
 * @property {(a:{folderPath:?string,filePath:?string}) => Promise<void>} clearSession             // src:2982
 * @property {() => Promise<?{folderPath:string,filePath:string,fileName:string,data:SessionData}>} chooseSession   // src:3064
 * @property {() => Promise<{folderPath:?string,canceled:boolean,files:Array<{name:string,webkitRelativePath:string,text:string,size:number,lastModified:number}>,images:Array<{name:string,webkitRelativePath:string,sourcePath:string,size:number,lastModified:number}>}>} chooseMarkdownFolder
 * @property {() => Promise<{data:Object}>} readPrefs                                               // src:3018 (optional in v1.0.0)
 * @property {(a:{data:Object}) => Promise<void>} writePrefs                                        // src:2957
 * @property {(a:{folderPath:?string,assetPath:string,fileName:string,dataUrl:string}) => Promise<{folderPath:string,assetPath:string,url:string}>} writeAsset   // src:2124
 * @property {(a:{sourceRoot:string,sourcePath:string,folderPath:?string,assetPath:string,fileName:string}) => Promise<{folderPath:string,assetPath:string,url:string}>} copyAsset
 * @property {(a:{folderPath:?string,assetPath:string}) => Promise<{url:string}>} assetUrl          // src:2999
 * @property {(a:{cards:Array<Object>}) => Promise<{folderPath:?string,exportedCount:number,canceled?:boolean}>} exportCards   // src:3135
 * @property {(a:{folderPath:?string,data:Object}) => Promise<{folderPath:?string}>} writeProvenanceSession   // src:3178
 * @property {() => Promise<{confirmed:boolean}>} confirmDisengage                                  // src:3104
 */

/** Canonical method list — single source of truth for capability detection. */
export const PLATFORM_METHODS = Object.freeze([
  'defaultFolder', 'readSession', 'writeSession', 'clearSession', 'chooseSession', 'chooseMarkdownFolder',
  'readPrefs', 'writePrefs', 'writeAsset', 'copyAsset', 'assetUrl', 'exportCards',
  'writeProvenanceSession', 'confirmDisengage',
]);

/** Thrown when a method is called on an adapter that doesn't provide it.
 *  Replaces v1.0.0's silent `if (!window.prismAnchor?.x) { setRStatus('REQUIRES ELECTRON'); return; }`. */
export class PlatformUnsupportedError extends Error {
  constructor(method) {
    super(`Platform method not supported in this environment: ${method}`);
    this.name = 'PlatformUnsupportedError';
    this.method = method;
  }
}

/** Thrown when persistence fails due to storage limits.
 *  Replaces v1.0.0's silent localStorage quota swallow (src:2949). */
export class PlatformQuotaError extends Error {
  constructor(cause) {
    super('Storage quota exceeded or storage unavailable');
    this.name = 'PlatformQuotaError';
    this.cause = cause;
  }
}

/**
 * Wrap a raw adapter into a complete Platform: every method present, capability
 * flags exposed, and missing methods throw a typed error instead of failing silently.
 * @param {Partial<Platform>} adapter
 * @param {{label?:string}} [meta]
 * @returns {Platform & {capabilities: Record<string,boolean>, label: string, supports(method:string):boolean}}
 */
export function wrapPlatform(adapter, meta = {}) {
  const capabilities = {};
  const api = {
    label: meta.label || adapter.label || 'unknown',
    capabilities,
    supports: (method) => Boolean(capabilities[method]),
  };

  for (const method of PLATFORM_METHODS) {
    const fn = typeof adapter[method] === 'function' ? adapter[method].bind(adapter) : null;
    capabilities[method] = Boolean(fn);
    api[method] = fn
      ? fn
      : async () => { throw new PlatformUnsupportedError(method); };
  }

  return api;
}

/**
 * Resolve once pywebview's bridge is usable. pywebview injects `window.pywebview` only after
 * the page has loaded, creates `.api` EMPTY, fills it in later, then fires 'pywebviewready'.
 * Detecting earlier binds zero methods (every control then reports "… REQUIRES HOST").
 * @param {{pywebview?: {api?: object}, addEventListener: Function}} [win]
 */
export function pywebviewReady(win = window) {
  if (Object.keys(win.pywebview?.api ?? {}).length) return Promise.resolve();
  return new Promise((resolve) => win.addEventListener('pywebviewready', () => resolve(), { once: true }));
}

/**
 * Detect the environment and build the active Platform.
 * Priority: explicit override → injected host (window.prismAnchor) → pywebview → browser.
 * All inputs are injectable so this is unit-testable without a real host.
 * @param {{host?:object, pywebviewApi?:object, storage?:object, force?:'host'|'pywebview'|'browser', adapters?:object}} [opts]
 */
export async function createPlatform(opts = {}) {
  const { force, adapters = {} } = opts;
  const win = typeof window !== 'undefined' ? window : undefined;
  const host = opts.host ?? win?.prismAnchor;
  const pywebviewApi = opts.pywebviewApi ?? win?.pywebview?.api;
  const storage = opts.storage ?? win?.localStorage;

  // Lazy imports so the renderer only pulls the adapter it needs.
  const pick = force
    || (host ? 'host' : (pywebviewApi ? 'pywebview' : 'browser'));

  if (pick === 'host') {
    const { createHostBridgeAdapter } = adapters.host || await import('./passthrough.js');
    return wrapPlatform(createHostBridgeAdapter(host), { label: 'host-bridge' });
  }
  if (pick === 'pywebview') {
    const { createPywebviewAdapter } = adapters.pywebview || await import('./passthrough.js');
    return wrapPlatform(createPywebviewAdapter(pywebviewApi), { label: 'pywebview' });
  }
  const { createBrowserAdapter } = adapters.browser || await import('./browser.js');
  return wrapPlatform(createBrowserAdapter({ storage }), { label: 'browser' });
}
