// ═══════════════════════════════════════════════
// ui/main.js — browser entry point (loaded by index.html)
//
// Detects the backend (host / pywebview / browser), builds the controller,
// exposes the handler names the existing inline markup calls, wires top-level
// events, and boots. This is the ONLY file that touches window globals — so the
// controller (app.js) stays clean and unit-testable.
// ═══════════════════════════════════════════════

import { createPlatform, pywebviewReady } from '../platform/contract.js';
import { createApp } from './app.js';
import { wireResizers } from './render.js';

const $ = (id) => document.getElementById(id);

(async () => {
  // backend/app.py marks its URL: in the desktop window the Python bridge arrives after the page.
  if (new URLSearchParams(location.search).get('host') === 'pywebview') {
    const status = $('rst-msg'); if (status) status.textContent = 'CONNECTING TO BACKEND';
    await pywebviewReady();
  }
  const platform = await createPlatform();
  const app = createApp(platform);

  // Expose the names v1.0.0's inline onclick handlers expect (faithful markup).
  const EXPOSED = [
    'clearAnchorStation', 'handleSessionClick', 'toggleLPanel', 'toggleRPanel',
    'requestFolderImport',
    'toggleTagColorPopover', 'exportAnchorCards', 'finalizeAnchorProvenance',
    'setCols', 'toggleFlagView', 'selectCard', 'openCardPreview',
    'requestInlineEdit', 'toggleCardFlag', 'deleteCard', 'cancelInlineEdit',
    'saveInlineEdit', 'resolveImageReference', 'requestPreviewEdit',
    'cancelPreviewEdit', 'savePreviewEdit', 'closeRawPreview',
    // 3b-2: tag-color popover swatches generate these inline onclicks dynamically
    'setManualTagColor', 'clearManualTagColor',
  ];
  EXPOSED.forEach((name) => { window[name] = (...args) => app[name]?.(...args); });
  window.AnchorStation = app;

  // ── top-level event wiring (src:1711-1758) ────────────────────────────────
  $('folder-input')?.addEventListener('change', (e) => app.ingestFiles(e.target.files));
  $('file-input')?.addEventListener('change', (e) => app.ingestFiles(e.target.files));
  $('image-input')?.addEventListener('change', (e) => app.resolveImageFiles(e.target.files));
  $('anchor-search')?.addEventListener('input', (e) => app.onSearchInput(e.target.value));
  $('search-clear')?.addEventListener('click', () => app.onSearchClear());
  $('rp-raw-sec')?.addEventListener('click', () => { if (app.state.selectedIdx >= 0) app.requestPreviewEdit?.({}); });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { if (app.saveActiveEdit()) e.preventDefault(); }
    if (e.key === 'Escape') { app.closeRawPreview(); app.cancelInlineEdit(); app.closeTagColorPopover(); }
  });
  document.addEventListener('click', () => app.closeTagColorPopover());

  // drag & drop import (skip card-reorder drags)
  const isCardDrag = (e) => Boolean(e.target?.closest?.('.acard'));
  document.addEventListener('dragover', (e) => { if (isCardDrag(e)) return; e.preventDefault(); $('drag-ov')?.classList.add('show'); });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('drag-ov')?.classList.remove('show'); });
  document.addEventListener('drop', (e) => {
    if (isCardDrag(e)) return;
    e.preventDefault();
    $('drag-ov')?.classList.remove('show');
    app.ingestFiles(e.dataTransfer.files);
  });

  // draggable left/right panel borders (size-adjustable layout)
  wireResizers();

  // live clock
  setInterval(() => { const t = $('live-time'); if (t) t.textContent = new Date().toTimeString().slice(0, 8); }, 1000);

  await app.boot();
})();
