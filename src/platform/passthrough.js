// ═══════════════════════════════════════════════
// platform/passthrough.js — shared 1:1 adapter impl for the 14-method contract.
// hostBridge.js and pywebview.js are thin re-export shims over this. The two
// bindings differ ONLY in the no-arg convention:
//   host-bridge → window.prismAnchor (Electron / any injecting host); arg as-is.
//   pywebview   → window.pywebview.api (Python); undefined coerced to {} so the
//                 Python side always receives a dict.
// (Was two near-identical copies of this loop; now single-sourced.)
// ═══════════════════════════════════════════════

import { PLATFORM_METHODS } from './contract.js';

function passthrough(bridge, label, wrapArg) {
  if (!bridge) throw new Error(`${label}: no bridge object available`);
  const adapter = { label };
  for (const method of PLATFORM_METHODS) {
    if (typeof bridge[method] === 'function') {
      adapter[method] = (arg) => bridge[method](wrapArg(arg));
    }
  }
  return adapter;
}

/** Adapter over an injected `window.prismAnchor`. */
export function createHostBridgeAdapter(host = (typeof window !== 'undefined' ? window.prismAnchor : undefined)) {
  return passthrough(host, 'host-bridge', (arg) => arg);
}

/** Adapter over `window.pywebview.api` (Python backend). undefined → {} for the Python side. */
export function createPywebviewAdapter(api = (typeof window !== 'undefined' ? window.pywebview?.api : undefined)) {
  return passthrough(api, 'pywebview', (arg) => arg ?? {});
}
