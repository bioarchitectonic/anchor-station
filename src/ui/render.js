// ═══════════════════════════════════════════════
// ui/render.js — the view layer (DOM rendering), faithful to v1.0.0
//
// Stateless view functions: each takes `state` (+ a `ctrl` of click handlers
// for the left-panel widgets). Reads core/* for derivations; writes the DOM.
// cardHTML keeps v1.0.0's inline onclick handlers (window.* names), wired by
// ui/main.js — so the existing markup/CSS render byte-identically.
// ═══════════════════════════════════════════════

import { TAG_COLORS, normalizeTagKey, sortedTagList } from '../core/model.js';
import { hideDisplayTags, hideDisplayTitleAnchor } from '../core/parser.js';
import { flaggedCardCount } from '../core/filter.js';

const $ = (id) => document.getElementById(id);

// src:2726
export function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
export function escAttr(s) {
  return esc(String(s)).replace(/"/g, '&quot;');
}

// ── tag colors (src:1615 / 1632) ────────────────────────────────────────────
export function assignTagColors(state, options = {}) {
  if (options.rotate) state.tagColorOffset = (state.tagColorOffset + 1) % TAG_COLORS.length;
  state.tagColorMap = {};
  sortedTagList(state.allCards).forEach((tag, index) => {
    state.tagColorMap[normalizeTagKey(tag)] = TAG_COLORS[(index + 1 + state.tagColorOffset) % TAG_COLORS.length];
  });
}
export function tagColorFor(state, tag) {
  const key = normalizeTagKey(tag);
  if (!state.tagColorMap[key]) assignTagColors(state);
  return state.manualTagColors[key] || state.tagColorMap[key] || TAG_COLORS[0];
}

// ── left panel: tag filter rows (src:2196) ──────────────────────────────────
export function buildTagFilter(state, ctrl) {
  const tagSet = new Set();
  state.allCards.forEach((c) => c.tags.forEach((t) => tagSet.add(t)));

  const container = $('filter-rows');
  container.innerHTML = '';

  const addRow = (label, color, count) => {
    const row = document.createElement('div');
    row.className = 'filter-row' + (state.activeFilter === label && !state.activeFolder && !state.activeFile ? ' active' : '');
    row.innerHTML = `
      <div class="filter-dot" style="background:${color};color:${color}"></div>
      <div class="filter-label">${esc(label.toUpperCase())}</div>
      <div class="filter-count">${count}</div>`;
    row.onclick = () => ctrl.selectTag(label);
    container.appendChild(row);
  };

  addRow('ALL', '#f2b84b', state.allCards.length);
  [...tagSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })).forEach((t) => {
    const cnt = state.allCards.filter((c) => c.tags.includes(t)).length;
    addRow(t, tagColorFor(state, t), cnt);
  });
}

// ── left panel: folder tree (src:2231) ──────────────────────────────────────
export function buildFolderTree(state, ctrl) {
  const tree = $('folder-tree');
  if (!Object.keys(state.fileTree).length) {
    tree.innerHTML = '<div style="padding:14px 16px; font-family:var(--mono); font-size:11px; color:var(--txt3); letter-spacing:2px;">NO SESSION LOADED</div>';
    return;
  }
  tree.innerHTML = '';

  Object.entries(state.fileTree).forEach(([fKey, fData]) => {
    const folderCards = state.allCards.filter((c) => c.folder === fKey);
    const isActiveFol = state.activeFolder === fKey && !state.activeFile;

    const folderEl = document.createElement('div');
    folderEl.className = 'folder-item' + (isActiveFol ? ' active' : '');
    const isExpanded = !state.collapsedFolders[fKey];
    folderEl.innerHTML = `
      <button class="folder-icon" title="${isExpanded ? 'Collapse folder' : 'Expand folder'}">${isExpanded ? '▾' : '▸'}</button>
      <div class="folder-name">${esc(fData.display)}</div>
      <div class="folder-count">${folderCards.length}</div>`;
    folderEl.querySelector('.folder-icon').onclick = (e) => { e.stopPropagation(); ctrl.toggleFolderCollapse(fKey); };
    folderEl.onclick = () => ctrl.selectFolder(fKey);
    tree.appendChild(folderEl);

    if (!isExpanded) return;
    Object.entries(fData.files).forEach(([fname, cnt]) => {
      const isActiveFile = state.activeFolder === fKey && state.activeFile === fname;
      const fileEl = document.createElement('div');
      fileEl.className = 'file-item' + (isActiveFile ? ' active' : '');
      fileEl.innerHTML = `
        <button class="file-delete" type="button" title="Remove file from Anchor Station">×</button>
        <div class="file-dot"></div>
        <div class="file-name">${esc(fname)}</div>
        <div class="file-node-count">${cnt}</div>`;
      fileEl.querySelector('.file-delete').onclick = (e) => ctrl.deleteFile(e, fKey, fname);
      fileEl.onclick = (e) => { e.stopPropagation(); ctrl.selectFile(fKey, fname); };
      tree.appendChild(fileEl);
    });
  });
}

// ── subbar: tag chips (src:2297) ────────────────────────────────────────────
export function buildTagChips(state, ctrl) {
  const tagSet = new Set();
  let chipScope = [...state.allCards];
  if (state.activeFolder) chipScope = chipScope.filter((c) => c.folder === state.activeFolder);
  if (state.activeFile) chipScope = chipScope.filter((c) => c.source === state.activeFile);
  chipScope.forEach((c) => c.tags.forEach((t) => tagSet.add(t)));

  const container = $('tag-chips');
  container.innerHTML = '';
  if (state.flagView) return;
  if (!tagSet.size) return;

  const addChip = (label, color) => {
    const el = document.createElement('span');
    el.className = 'tchip' + (state.activeFilter === label ? ' on' : '');
    el.textContent = label.toUpperCase();
    el.style.borderColor = color;
    el.style.color = color;
    if (state.activeFilter === label) el.style.background = color + '18';
    el.onclick = () => ctrl.toggleChip(label);
    container.appendChild(el);
  };

  addChip('ALL', '#f2b84b');
  [...tagSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })).forEach((t) => addChip(t, tagColorFor(state, t)));
}

// ── center grid (src:2426 / 2456) ───────────────────────────────────────────
export function render(state, ctrl) {
  const grid = $('card-grid');
  grid.style.gridTemplateColumns = `repeat(${state.cols}, 1fr)`;
  grid.dataset.cols = String(state.cols);
  $('node-count').textContent = state.filtered.length;
  updateFlagViewButton(state);

  if (!state.filtered.length) {
    const isEmptyVault = state.allCards.length === 0;
    grid.innerHTML = `<div class="empty">
      <div class="empty-icon">⬡</div>
      <div class="empty-t">${isEmptyVault ? 'FOLDER EMPTY' : (state.flagView ? 'NO FLAGGED ANCHORS' : 'NO ANCHORS')}</div>
      <div class="empty-s">${isEmptyVault ? '// IMPORT FOLDER OR .MD FILES' : (state.flagView ? '// FLAG NOTE CARDS TO SEE THEM HERE' : '// NO ANCHORS MATCH ACTIVE TAGS')}</div>
    </div>`;
    return;
  }

  grid.innerHTML = state.filtered.map((c, i) => cardHTML(state, c, i)).join('');
  if (ctrl && typeof ctrl.bindCardDragHandlers === 'function') ctrl.bindCardDragHandlers();
}

export function cardHTML(state, c, i) {
  const cardIdx = state.allCards.indexOf(c);
  const tagHtml = c.tags.map((t) => {
    const col = tagColorFor(state, t);
    return `<span class="atag" style="border-color:${col};color:${col}">${esc(t)}</span>`;
  }).join('');

  const sel = state.selectedIdx === i ? ' selected' : '';
  const flagged = c.flagged ? ' flagged' : '';
  const flagOn = c.flagged ? ' on' : '';
  const editing = state.inlineEditingCardId === c.id;
  const folder = c.folderDisplay !== 'ROOT'
    ? `<span class="acard-source-sep">//</span><span class="acard-source-file">${esc(c.source)}</span>` : '';

  return `<div class="acard${sel}${flagged}${editing ? ' editing' : ''}" draggable="${editing ? 'false' : 'true'}" data-card-id="${escAttr(c.id)}" onclick="selectCard(${i})" ondblclick="openCardPreview(event, ${i})" oncontextmenu="requestInlineEdit(event, ${cardIdx})">
    <div class="acard-actions">
      <button type="button" class="acard-action acard-flag${flagOn}" title="Highlight note card" onclick="toggleCardFlag(event, ${cardIdx})">⚑</button>
      <button type="button" class="acard-action acard-delete" title="Clear note card" onclick="deleteCard(event, ${cardIdx})">×</button>
    </div>
    <div class="acard-source">
      <span class="acard-source-folder">${esc(c.folderDisplay)}</span>${folder}
    </div>
    <div class="acard-header">
      <div class="acard-num">// ${String(i + 1).padStart(3, '0')}</div>
      <div class="acard-title-wrap">
        <div class="acard-title${editing ? ' inline-edit-title' : ''}"${editing ? ` id="inline-edit-title-${escAttr(c.id)}" contenteditable="true" spellcheck="false" onclick="event.stopPropagation()"` : ''}>${esc(c.title)}</div>
        ${c.tags.length ? `<div class="acard-tags">${tagHtml}</div>` : ''}
      </div>
    </div>
    <div style="height:1px;background:var(--border);margin:0 18px"></div>
    <div class="acard-body">${editing ? inlineEditBodyHTML(c, cardIdx) : renderCardBody(c)}</div>
  </div>`;
}

// inline-edit body (src:2490) — contenteditable content + CANCEL/SAVE; onclicks
// resolve to the window.* names main.js exposes, same as cardHTML.
export function inlineEditBodyHTML(card, cardIdx) {
  return `
    <div class="inline-edit-content-text" id="inline-edit-content-${escAttr(card.id)}" contenteditable="true" spellcheck="false" onclick="event.stopPropagation()">${esc(card.content || '')}</div>
    <div class="inline-edit-actions">
      <button type="button" class="inline-edit-btn" onclick="cancelInlineEdit(event)">CANCEL</button>
      <button type="button" class="inline-edit-btn save" onclick="saveInlineEdit(event, ${cardIdx})">SAVE</button>
    </div>`;
}

// Anchor Station's focused emphasis convention: ***important term*** renders
// bold in read mode while the stored/editable Markdown remains untouched.
// Parse the raw text first and escape every emitted text fragment so emphasis
// never becomes an HTML-injection path.
export function renderInlineEmphasis(value) {
  const source = String(value || '');
  const pattern = /(^|[^*])\*\*\*(?!\s)([^\n]*?\S)\*\*\*(?!\*)/g;
  let html = '';
  let cursor = 0;
  let match;
  while ((match = pattern.exec(source))) {
    const open = match.index + match[1].length;
    const close = open + 3 + match[2].length;
    html += esc(source.slice(cursor, open));
    html += `<strong class="anchor-emphasis">${esc(match[2])}</strong>`;
    cursor = close + 3;
  }
  return html + esc(source.slice(cursor));
}

// src:2734
export function renderCardBody(card) {
  const attachments = Array.isArray(card.attachments) ? card.attachments : [];
  let content = hideDisplayTitleAnchor(card.content || '');
  const renderedAttachments = [];
  let protectedContent = '';
  let markerPrefix = '\uE000ANCHOR_STATION_ATTACHMENT_';
  while (content.includes(markerPrefix)) markerPrefix += '_';

  // Protect attachment tokens before hiding tags. A Markdown image URL may
  // legitimately contain a `#fragment`; changing it first would prevent the
  // attachment from being found and rendered.
  attachments.forEach((attachment) => {
    if (attachment.type !== 'image' || !attachment.token) return;
    const index = content.indexOf(attachment.token);
    if (index < 0) return;
    const marker = `${markerPrefix}${renderedAttachments.length}\uE001`;
    protectedContent += content.slice(0, index) + marker;
    renderedAttachments.push({ marker, html: renderAttachment(attachment, card) });
    content = content.slice(index + attachment.token.length);
  });
  protectedContent += content;

  content = hideDisplayTags(protectedContent);
  let html = '';
  renderedAttachments.forEach((attachment) => {
    const index = content.indexOf(attachment.marker);
    if (index < 0) return;
    html += renderInlineEmphasis(content.slice(0, index));
    html += attachment.html;
    content = content.slice(index + attachment.marker.length);
  });
  html += renderInlineEmphasis(content);
  return html;
}

export function renderAttachment(attachment, card) {
  if (attachment.url) {
    return `<img class="acard-image" src="${escAttr(attachment.url)}" alt="${escAttr(attachment.original || attachment.fileName || 'Anchor image')}">`;
  }
  // The name comes from the note, so it travels as data, never inside the handler's code.
  return `<button type="button" class="acard-image-missing" data-card-id="${escAttr(card.id)}" data-original="${escAttr(attachment.original || '')}" onclick="resolveImageReference(event, this.dataset.cardId, this.dataset.original)">${esc(attachment.token || attachment.original || 'UNRESOLVED IMAGE')}</button>`;
}

// ── right detail panel (src:2447 / 2774) ────────────────────────────────────
export function resetDetailPanel() {
  $('rp-src').textContent = '—';
  $('rp-node').textContent = '—';
  $('rp-chars').textContent = '—';
  $('rp-lines').textContent = '—';
  $('rp-folder').textContent = '—';
  $('rp-raw').textContent = '// SELECT AN ANCHOR';
}
export function updateDetailPanel(state, c, i) {
  $('rp-src').textContent = c.source;
  $('rp-node').textContent = String(i + 1).padStart(3, '0');
  $('rp-chars').textContent = c.content.length;
  $('rp-lines').textContent = c.content.split('\n').length;
  $('rp-folder').textContent = c.folderDisplay;
  $('rp-raw').textContent = c.content;
}

// src:2902
export function updateFlagViewButton(state) {
  const btn = $('flag-view-btn');
  if (!btn) return;
  btn.textContent = `FLAGGED ${flaggedCardCount(state.allCards)}`;
  btn.classList.toggle('on', state.flagView);
}

// the DOM half of setCols (src:2874)
export function setColsDom(n) {
  document.querySelectorAll('.subbar-right .gcol-btn:not(.flag-view-btn)').forEach((b) => {
    b.classList.toggle('on', Number(b.textContent.trim()) === n);
  });
  const grid = $('card-grid');
  grid.style.gridTemplateColumns = `repeat(${n}, 1fr)`;
  grid.dataset.cols = String(n);
}

// ── tag-color popover (src:1656) ────────────────────────────────────────────
// swatch onclicks call the window.* names main.js exposes (setManualTagColor /
// clearManualTagColor), same pattern as cardHTML.
export function renderTagColorPopover(state) {
  const popover = $('tag-color-popover');
  if (!popover) return;
  popover.classList.toggle('open', state.tagColorPopoverOpen);
  if (!state.tagColorPopoverOpen) return;

  const tags = sortedTagList(state.allCards);
  if (!tags.length) {
    popover.innerHTML = '<div class="tag-color-popover-title">// TAG COLORS</div><div class="tag-color-empty">NO TAGS LOADED</div>';
    return;
  }

  const rows = tags.map((tag) => {
    const current = tagColorFor(state, tag);
    const encodedTag = encodeURIComponent(tag);
    const swatches = TAG_COLORS.map((color) => (
      `<button class="tag-color-swatch${current === color ? ' on' : ''}" type="button" style="--tag-color:${color}" onclick="setManualTagColor(decodeURIComponent('${encodedTag}'), '${color}')" aria-label="Set ${escAttr(tag)} to ${color}"></button>`
    )).join('');
    return `
      <div class="tag-color-pick-row">
        <div class="tag-color-name" style="color:${current}" title="${escAttr(tag)}">${esc(tag.toUpperCase())}</div>
        <div class="tag-color-swatches">
          ${swatches}
          <button class="tag-color-auto" type="button" onclick="clearManualTagColor(decodeURIComponent('${encodedTag}'))" title="Use auto color">A</button>
        </div>
      </div>`;
  }).join('');

  popover.innerHTML = `
    <div class="tag-color-popover-title">// TAG COLORS</div>
    <div class="tag-color-popover-list">${rows}</div>`;
}

// ── panel resizers (drag the left/right borders to resize; src:3276-3331) ─────
// Faithful 1:1 port of v1.0.0's two resizer IIFEs. Pure DOM event wiring; `doc`
// is injectable so it's testable under jsdom.
export function wireResizers(doc = document) {
  const setup = (handleId, panelId, min, max, sign) => {
    const el = doc.getElementById(handleId);
    const panel = doc.getElementById(panelId);
    if (!el || !panel) return;
    let dragging = false, startX = 0, startWidth = 0;
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true; el.classList.add('active');
      startX = e.clientX; startWidth = panel.offsetWidth;
      doc.body.style.cursor = 'col-resize';
      doc.body.style.userSelect = 'none';
    });
    doc.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const w = Math.max(min, Math.min(max, startWidth + sign * (e.clientX - startX)));
      panel.style.width = `${w}px`;
    });
    doc.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false; el.classList.remove('active');
      doc.body.style.cursor = ''; doc.body.style.userSelect = '';
    });
    // double-click the handle → snap the panel back to its CSS default width
    el.addEventListener('dblclick', (e) => {
      e.preventDefault();
      panel.style.width = '';
    });
  };
  setup('lresizer', 'lpanel', 140, 480, +1);  // left panel grows on rightward drag
  setup('rresizer', 'rpanel', 160, 480, -1);  // right panel grows on leftward drag
}
