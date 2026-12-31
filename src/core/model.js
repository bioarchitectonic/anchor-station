// ═══════════════════════════════════════════════
// core/model.js — Card identity, ordering, tag-color helpers
//
// Phase 1 extraction from anchor-station-v1.0.0.html.
// FAITHFUL: behavior preserved 1:1. Difference vs original = these are pure
// (no module-level globals, no DOM). Functions that mutated `allCards` /
// `savedCardOrder` globals now take + return their inputs explicitly.
// Source line refs are noted per function.
// ═══════════════════════════════════════════════

// src:1599
export const TAG_COLORS = ['#f2b84b', '#6fe0a6', '#a98cff', '#f6d36f', '#ff6f7f', '#75a7ff', '#ff9c5c', '#42d6c2'];

// src:1602
export function normalizeTagKey(tag) {
  return String(tag || '').trim().toLowerCase();
}

// src:1606 — was defaulted to global allCards; now requires the cards array.
export function sortedTagList(cards = []) {
  const tags = new Map();
  cards.forEach(card => (card.tags || []).forEach(tag => {
    const key = normalizeTagKey(tag);
    if (key && !tags.has(key)) tags.set(key, tag);
  }));
  return [...tags.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

// src:1623
export function cleanManualTagColors(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return Object.entries(saved).reduce((colors, [tag, color]) => {
    const key = normalizeTagKey(tag);
    if (key && TAG_COLORS.includes(color)) colors[key] = color;
    return colors;
  }, {});
}

// src:2393 — FNV-1a over folder::source::title::content → deterministic, content-addressed id.
export function cardIdentity(card) {
  const raw = [card.folder, card.source, card.title, card.content].join('::');
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 'anchor-' + (hash >>> 0).toString(36);
}

// src:2379
export function withCardId(card) {
  return { ...card, id: card.id || cardIdentity(card) };
}

// src:2383 — was: mutate global allCards. Now: (cards) => new array with deduped ids.
export function ensureCardIds(cards) {
  const used = {};
  return cards.map(card => {
    const baseId = card.id || cardIdentity(card);
    used[baseId] = (used[baseId] || 0) + 1;
    const id = used[baseId] === 1 ? baseId : `${baseId}-${used[baseId]}`;
    return { ...card, id };
  });
}

// src:1860 — mutates the passed array's titles in place (matches original).
export function disambiguateCardTitles(cards) {
  const seen = {}, used = {};
  cards.forEach(c => { seen[c.title] = (seen[c.title] || 0) + 1; });
  cards.forEach(c => {
    if (seen[c.title] > 1) { used[c.title] = (used[c.title] || 0) + 1; c.title += ' (' + used[c.title] + ')'; }
  });
  return cards;
}

// src:2403
export function cardOrderIds(cards) {
  return cards.map(c => c.id);
}

// src:2407 — was: mutate globals allCards + savedCardOrder.
// Now: (cards, savedOrder) => { cards: sorted, order: refreshed }.
export function applySavedCardOrder(cards, savedOrder = []) {
  const order = savedOrder.filter(id => cards.some(c => c.id === id));
  if (!order.length) {
    return { cards, order: cardOrderIds(cards) };
  }
  const ranked = new Map(order.map((id, i) => [id, i]));
  const sorted = [...cards].sort((a, b) => {
    const ai = ranked.has(a.id) ? ranked.get(a.id) : Number.MAX_SAFE_INTEGER;
    const bi = ranked.has(b.id) ? ranked.get(b.id) : Number.MAX_SAFE_INTEGER;
    return ai - bi;
  });
  return { cards: sorted, order: cardOrderIds(sorted) };
}
