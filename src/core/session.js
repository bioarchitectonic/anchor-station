// ═══════════════════════════════════════════════
// core/session.js — Session payload build + load-time normalization/validation
//
// Phase 1 extraction from anchor-station-v1.0.0.html. FAITHFUL to the
// pure half of anchorPayload (src:2921) and applySessionData (src:3039).
//
// EXCLUDED on purpose (these are NOT pure → belong to other layers):
//   - restoreAttachmentUrls()  → platform/ (needs window.prismAnchor.assetUrl)
//   - assignTagColors()        → ui/ (paints DOM state)
// ═══════════════════════════════════════════════

import { TAG_COLORS, cleanManualTagColors, cardOrderIds, disambiguateCardTitles } from './model.js';
import { anchorTitleFromBlock, tagsFromContent, imageRefsFromContent } from './parser.js';

// src:3040 — the original gate. Content is the source of truth; everything else is cache.
export function isValidSessionData(data) {
  return Boolean(data) && Array.isArray(data.allCards);
}

// A stored image's url holds the local server's port, which is new on every launch. It is looked
// up again on load, so it stays out of the saved file: saving it made every launch a "change".
function withoutAssetUrls(card) {
  if (!Array.isArray(card.attachments) || !card.attachments.some((a) => a.assetPath && a.url)) return card;
  return { ...card, attachments: card.attachments.map((a) => { if (!a.assetPath) return a; const { url, ...rest } = a; return rest; }) };
}

// src:2921 — build the on-disk/localStorage payload from explicit state.
export function buildSessionPayload(state = {}) {
  const {
    allCards = [],
    fileTree = {},
    collapsedFolders = {},
    savedCardOrder = [],
    tagColorOffset = 0,
    manualTagColors = {},
    provenanceSession = null,
  } = state;

  return {
    savedAt: new Date().toISOString(),
    allCards: allCards.map(withoutAssetUrls),
    fileTree,
    collapsedFolders,
    cardOrder: savedCardOrder.length ? savedCardOrder : cardOrderIds(allCards),
    tagColorOffset,
    manualTagColors,
    // An import record that is still open travels with the session, so quitting before finalize keeps it.
    ...(provenanceSession && !provenanceSession.finalized_at ? { provenanceSession } : {}),
  };
}

// src:3039 — re-derive title/tags/attachments from content, disambiguate, coerce prefs.
// Returns normalized state; caller (platform/ui) then restores asset URLs + assigns colors.
// `ok:false` mirrors applySessionData returning false on invalid input.
export function normalizeSessionData(data) {
  if (!isValidSessionData(data)) return { ok: false };

  const allCards = data.allCards.map(card => ({
    ...card,
    title: anchorTitleFromBlock(card.content || '') || card.title,
    tags: tagsFromContent(card.content || ''),
    attachments: Array.isArray(card.attachments) ? card.attachments : imageRefsFromContent(card.content || ''),
  }));
  disambiguateCardTitles(allCards);

  return {
    ok: true,
    allCards,
    fileTree: data.fileTree || {},
    collapsedFolders: data.collapsedFolders || {},
    savedCardOrder: Array.isArray(data.cardOrder) ? data.cardOrder : [],
    tagColorOffset: Number.isInteger(data.tagColorOffset) ? data.tagColorOffset % TAG_COLORS.length : 0,
    manualTagColors: cleanManualTagColors(data.manualTagColors),
    provenanceSession: Array.isArray(data.provenanceSession?.source_files) ? data.provenanceSession : null,
  };
}
