// ═══════════════════════════════════════════════
// core/filter.js — the pure filtering computation behind applyFilter()
//
// Phase 3a extraction from anchor-station-v1.0.0.html (src:2330-2361).
// FAITHFUL: same predicate order (flag → folder → file → tag → search).
// Excluded (UI, stays in ui/): selectedIdx bookkeeping, buildTagFilter/Chips,
// render(), node-count DOM write.
// ═══════════════════════════════════════════════

// src:2910
export function flaggedCardCount(cards) {
  return cards.filter(c => c.flagged).length;
}

// src:2335 — flag view auto-disables itself when nothing is flagged.
// UI calls this to keep its `flagView` global in sync; filterCards applies the same rule.
export function resolveFlagView(flagView, cards) {
  return Boolean(flagView) && cards.some(c => c.flagged);
}

/**
 * Compute the visible card list from the full set + the current filter state.
 * @param {Array<Object>} allCards
 * @param {{activeFilter?:string, activeFolder?:?string, activeFile?:?string, searchQuery?:string, flagView?:boolean}} [state]
 * @returns {Array<Object>}
 */
export function filterCards(allCards, state = {}) {
  const {
    activeFilter = 'ALL',
    activeFolder = null,
    activeFile = null,
    searchQuery = '',
    flagView = false,
  } = state;

  let base = [...allCards];

  if (resolveFlagView(flagView, base)) {            // src:2339
    base = base.filter(c => c.flagged);
  } else {
    if (activeFolder) base = base.filter(c => c.folder === activeFolder);   // src:2343
    if (activeFile)   base = base.filter(c => c.source === activeFile);     // src:2344
    if (activeFilter !== 'ALL') base = base.filter(c => c.tags.includes(activeFilter)); // src:2347
  }

  if (searchQuery) {                                // src:2351 — match across title/content/source/folder/tags
    const q = searchQuery.toLowerCase();
    base = base.filter(c => [
      c.title,
      c.content,
      c.source,
      c.folderDisplay,
      c.folder,
      ...(c.tags || []),
    ].join('\n').toLowerCase().includes(q));
  }

  return base;
}
