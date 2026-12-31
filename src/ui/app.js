// ═══════════════════════════════════════════════
// ui/app.js — the controller (orchestration)
//
// createApp(platform) wires core/* (pure logic) + platform/* (backend seam) +
// render.js (view) into the running app. Holds the single state object.
//
// Phase 3b scope = the browse/import/filter/persist spine, faithfully ported
// from v1.0.0's init/applyFilter/select/ingest/session paths. Mutation handlers
// (inline/preview edit, delete, drag-reorder, image-resolve, export, provenance
// finalize, session chooser/disengage, tag-color popover) are explicit
// `deferred()` stubs → ported in 3b-2. They are clearly labeled, never silent.
//
// Bonus hygiene already folded in: autosave is DEBOUNCED (v1.0.0 wrote on every
// micro-action → the 200+ backup storm). Errors surface instead of being swallowed.
// ═══════════════════════════════════════════════

import { createState } from './state.js';
import {
  render, buildTagFilter, buildFolderTree, buildTagChips,
  updateDetailPanel, resetDetailPanel, updateFlagViewButton,
  assignTagColors, setColsDom, renderCardBody, renderTagColorPopover, esc,
} from './render.js';
import {
  parseMD, tagsFromContent, syncDisplayTitleAnchor, anchorTitleFromBlock,
  imageRefsFromContent, IMAGE_FILE_RE,
} from '../core/parser.js';
import { ensureCardIds, applySavedCardOrder, cardOrderIds, normalizeTagKey, TAG_COLORS } from '../core/model.js';
import { filterCards, resolveFlagView } from '../core/filter.js';
import { buildSessionPayload, normalizeSessionData } from '../core/session.js';
import {
  createProvenanceSession, addProvenanceSources, recordSourceRead, finalizeProvenance,
} from '../core/provenance.js';

const $ = (id) => document.getElementById(id);

export function createApp(platform, options = {}) {
  const state = createState();
  const AUTOSAVE_MS = Number.isFinite(options.autosaveMs) ? options.autosaveMs : 800;
  let autosaveTimer = null;
  let loadFailed = false;                          // a session file is there but could not be read

  const ctrl = {};
  const setRStatus = (msg) => { const el = $('rst-msg'); if (el) el.textContent = msg; };
  // Stays in front of the routine status lines, so a fallback to the default session is not mistaken for the real one.
  const missingNote = () => (state.lastSessionMissing ? 'LAST SESSION NOT FOUND · ' : '');
  const setSessionLoaded = (on) => $('session-loader')?.classList.toggle('session-loaded', Boolean(on));
  const deferred = (name) => setRStatus(`// 3b-2: ${name} not yet wired`);

  // ── render / filter ───────────────────────────────────────────────────────
  function init(opts = {}) {
    const preserveView = Boolean(opts.preserveView);
    const selectedCardId = preserveView && state.selectedIdx >= 0 ? state.filtered[state.selectedIdx]?.id : null;

    state.allCards = ensureCardIds(state.allCards);
    const ord = applySavedCardOrder(state.allCards, state.savedCardOrder);
    state.allCards = ord.cards;
    state.savedCardOrder = ord.order;

    if (state.activeFolder && !state.fileTree[state.activeFolder]) { state.activeFolder = null; state.activeFile = null; }
    if (state.activeFolder && state.activeFile && !state.fileTree[state.activeFolder]?.files?.[state.activeFile]) state.activeFile = null;
    if (!preserveView && !state.activeFolder) { state.activeFilter = 'ALL'; state.selectedIdx = -1; }
    if (preserveView && state.activeFilter !== 'ALL' && !state.allCards.some((c) => c.tags.includes(state.activeFilter))) state.activeFilter = 'ALL';

    state.filtered = [...state.allCards];
    assignTagColors(state);
    buildFolderTree(state, ctrl);
    buildTagFilter(state, ctrl);
    buildTagChips(state, ctrl);
    applyFilter({ preserveSelection: preserveView, selectedCardId });

    const folders = Object.keys(state.fileTree).length;
    const files = Object.values(state.fileTree).reduce((a, f) => a + Object.keys(f.files).length, 0);
    const meta = $('file-meta');
    if (meta) meta.innerHTML = `// <b>${folders} FOLDER${folders !== 1 ? 'S' : ''}</b> &nbsp;·&nbsp; ${files} FILES &nbsp;·&nbsp; ${state.allCards.length} ANCHORS`;
    setSessionLoaded(Boolean(state.allCards.length));
    autosave();
  }

  function applyFilter(opts = {}) {
    const preserveSelection = Boolean(opts.preserveSelection);
    const selectedCardId = opts.selectedCardId || (preserveSelection && state.selectedIdx >= 0 ? state.filtered[state.selectedIdx]?.id : null);
    state.inlineEditingCardId = null;
    state.flagView = resolveFlagView(state.flagView, state.allCards);

    state.filtered = filterCards(state.allCards, state);
    state.selectedIdx = preserveSelection && selectedCardId ? state.filtered.findIndex((c) => c.id === selectedCardId) : -1;
    if (state.selectedIdx < 0) { resetDetailPanel(); ctrl.closeRawPreview(); }

    buildTagFilter(state, ctrl);
    buildTagChips(state, ctrl);
    updateFlagViewButton(state);
    render(state, ctrl);
    if (state.selectedIdx >= 0 && state.filtered[state.selectedIdx]) updateDetailPanel(state, state.filtered[state.selectedIdx], state.selectedIdx);
    const nc = $('node-count'); if (nc) nc.textContent = state.filtered.length;
  }

  function selectCard(i) {
    if (state.inlineEditingCardId && state.filtered[i]?.id !== state.inlineEditingCardId) state.inlineEditingCardId = null;
    state.selectedIdx = i;
    render(state, ctrl);
    const c = state.filtered[i];
    if (c) { updateDetailPanel(state, c, i); setRStatus('ANCHOR ' + String(i + 1).padStart(3, '0') + ' SELECTED'); }
  }

  function setCols(n) {
    state.inlineEditingCardId = null;
    state.cols = n;
    setColsDom(n);
  }

  function toggleFlagView() {
    state.flagView = !state.flagView;
    if (state.flagView) { state.activeFilter = 'ALL'; state.activeFolder = null; state.activeFile = null; }
    applyFilter();
    setRStatus(state.flagView ? 'FLAGGED ANCHORS' : `ALL ANCHORS · ${state.allCards.length}`);
  }

  // ── left-panel selections (handlers passed into render builders) ───────────
  function selectTag(label) { state.activeFilter = label; state.activeFolder = null; state.activeFile = null; applyFilter(); buildFolderTree(state, ctrl); }
  function selectFolder(fKey) { state.activeFolder = fKey; state.activeFile = null; state.activeFilter = 'ALL'; applyFilter(); buildFolderTree(state, ctrl); }
  function selectFile(fKey, fname) { state.activeFolder = fKey; state.activeFile = fname; state.activeFilter = 'ALL'; applyFilter(); buildFolderTree(state, ctrl); }
  function toggleChip(label) { state.activeFilter = state.activeFilter === label ? 'ALL' : label; applyFilter(); }
  function toggleFolderCollapse(fKey) { state.collapsedFolders[fKey] = !state.collapsedFolders[fKey]; buildFolderTree(state, ctrl); }

  function onSearchInput(value) {
    state.searchQuery = String(value).trim();
    $('search-wrap')?.classList.toggle('has-query', Boolean(state.searchQuery));
    applyFilter();
  }
  function onSearchClear() {
    state.searchQuery = '';
    const s = $('anchor-search'); if (s) s.value = '';
    $('search-wrap')?.classList.remove('has-query');
    applyFilter();
    $('anchor-search')?.focus();
  }

  // ── import (folder / .md) ──────────────────────────────────────────────────
  function startProvenance(files) {
    if (!files.length) return;
    const now = new Date();
    if (!state.provenanceSession || state.provenanceSession.finalized_at) {
      state.provenanceSession = createProvenanceSession({ files, initialNodeCount: state.allCards.length, now });
      setRStatus(`PROVENANCE STARTED · ${state.provenanceSession.source_file}`);
    } else {
      setRStatus(`PROVENANCE ACTIVE · ${state.provenanceSession.source_file}`);
    }
    addProvenanceSources(state.provenanceSession, files);
  }

  function readMarkdownSource(source) {
    if (typeof source.text === 'string') return Promise.resolve(source.text);
    if (typeof source.text === 'function') return source.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (event) => resolve(event.target.result);
      reader.onerror = () => reject(reader.error || new Error(`Unable to read ${source.name || 'Markdown file'}`));
      reader.readAsText(source);
    });
  }

  async function ingestMarkdownSources(sourceList, {
    emptyStatus = null,
    imageSources = null,
    imageSourceRoot = null,
  } = {}) {
    const sources = [...(sourceList || [])];
    const mdSources = sources.filter((source) => String(source.name || '').toLowerCase().endsWith('.md'));
    const availableImages = imageSources == null
      ? sources.filter((source) => IMAGE_FILE_RE.test(String(source.name || '')))
      : [...imageSources];
    if (!mdSources.length) {
      if (availableImages.length) {
        return resolveImageFiles(availableImages, { sourceRoot: imageSourceRoot });
      }
      if (emptyStatus) setRStatus(emptyStatus);
      else deferred('image import');
      return { importedFiles: 0, importedCards: 0 };
    }

    const importJobs = mdSources.map((source) => {
      const relPath = source.webkitRelativePath || source.relativePath || source.name;
      const parts = relPath.split('/');
      let folderKey, folderDisplay;
      if (parts.length >= 3) {
        folderKey = parts.slice(0, parts.length - 1).join('/');
        folderDisplay = parts.slice(1, parts.length - 1).join(' / ') || parts[0];
      } else if (parts.length === 2) {
        folderKey = parts[0]; folderDisplay = parts[0];
      } else {
        folderKey = '__root__'; folderDisplay = 'ROOT';
      }
      const fileName = parts[parts.length - 1].replace(/\.md$/i, '');
      return { source, relPath, folderKey, folderDisplay, fileName };
    }).filter((job) => !state.allCards.some((c) => c.source === job.fileName && c.folder === job.folderKey));

    if (!importJobs.length) {
      let resolvedImages = 0;
      let failedImages = 0;
      if (availableImages.length) {
        const result = await resolveImageFiles(availableImages, {
          sourceRoot: imageSourceRoot,
          skipInit: true,
          quiet: true,
        });
        resolvedImages = result.resolved || 0;
        failedImages = result.failed || 0;
      }
      init({ preserveView: true });
      setRStatus(failedImages
        ? `FILES ALREADY LOADED · ${failedImages} IMAGE COPY FAILED`
        : resolvedImages
        ? `FILES ALREADY LOADED · RESOLVED ${resolvedImages} IMAGE${resolvedImages !== 1 ? 'S' : ''}`
        : 'IMPORT SKIPPED · FILES ALREADY LOADED');
      return { importedFiles: 0, importedCards: 0, resolvedImages, failedImages };
    }

    startProvenance(importJobs.map((job) => job.source));
    const loadedJobs = await Promise.all(importJobs.map(async (job) => ({
      ...job,
      text: await readMarkdownSource(job.source),
    })));

    let importedCards = 0;
    loadedJobs.forEach(({ text, relPath, folderKey, folderDisplay, fileName }) => {
      const cards = parseMD(text, fileName, folderKey, folderDisplay);
      cards.forEach((card) => { card.sourcePath = relPath; });
      recordSourceRead(state.provenanceSession, relPath, text, cards.length);
      if (!state.fileTree[folderKey]) state.fileTree[folderKey] = { display: folderDisplay, files: {} };
      state.fileTree[folderKey].files[fileName] = cards.length;
      state.allCards.push(...cards);
      importedCards += cards.length;
    });

    let resolvedImages = 0;
    let failedImages = 0;
    if (availableImages.length) {
      const result = await resolveImageFiles(availableImages, {
        sourceRoot: imageSourceRoot,
        skipInit: true,
        quiet: true,
      });
      resolvedImages = result.resolved || 0;
      failedImages = result.failed || 0;
    }
    init({ preserveView: true });
    if (failedImages) setRStatus(`IMPORTED ${loadedJobs.length} FILE${loadedJobs.length !== 1 ? 'S' : ''} · ${failedImages} IMAGE COPY FAILED`);
    else if (resolvedImages) setRStatus(`IMPORTED ${loadedJobs.length} FILE${loadedJobs.length !== 1 ? 'S' : ''} · RESOLVED ${resolvedImages} IMAGE${resolvedImages !== 1 ? 'S' : ''}`);
    return { importedFiles: loadedJobs.length, importedCards, resolvedImages, failedImages };
  }

  function ingestFiles(fileList) {
    return ingestMarkdownSources(fileList).catch((error) => {
      setRStatus(`IMPORT ERROR · ${error?.message || 'CHECK FILE ACCESS'}`);
      return { error };
    });
  }

  async function requestFolderImport() {
    if (!platform.supports('chooseMarkdownFolder')) {
      const input = $('folder-input');
      if (input) { input.value = ''; input.click(); }
      return { fallback: true };
    }

    try {
      const result = await platform.chooseMarkdownFolder();
      if (!result || result.canceled) {
        setRStatus('FOLDER IMPORT CANCELED');
        return { canceled: true };
      }
      return await ingestMarkdownSources(result.files || [], {
        emptyStatus: 'NO MARKDOWN FILES FOUND',
        imageSources: result.images || [],
        imageSourceRoot: result.folderPath,
      });
    } catch (error) {
      setRStatus(`FOLDER IMPORT ERROR · ${error?.message || 'CHECK FOLDER ACCESS'}`);
      return { error };
    }
  }

  // ── persistence (debounced autosave; errors surfaced) ──────────────────────
  function autosave() {
    if (autosaveTimer) clearTimeout(autosaveTimer);
    const fire = () => saveSessionNow()
      .then(() => setRStatus(`${missingNote()}LOCAL FILE SYNCED · ${state.allCards.length} ANCHORS`))
      .catch(() => setRStatus(`SYNC ERROR · ${state.allCards.length} ANCHORS IN MEMORY`));
    if (AUTOSAVE_MS <= 0) { fire(); return; }
    autosaveTimer = setTimeout(fire, AUTOSAVE_MS);
  }

  async function saveSessionNow() {
    const data = buildSessionPayload(state);
    const res = await platform.writeSession({ folderPath: state.anchorFolderPath, filePath: state.anchorSessionFilePath, data });
    if (res) {
      if (res.folderPath !== undefined) state.anchorFolderPath = res.folderPath;
      if (res.filePath !== undefined) state.anchorSessionFilePath = res.filePath;
    }
    return res;
  }

  async function restoreAttachmentUrls(cards) {
    if (!platform.supports('assetUrl')) return cards;
    for (const card of cards) {
      if (!Array.isArray(card.attachments)) continue;
      for (const att of card.attachments) {
        if (att.type !== 'image' || !att.assetPath) continue;
        try {
          const r = await platform.assetUrl({ folderPath: state.anchorFolderPath, assetPath: att.assetPath });
          att.url = r.url; att.missing = false;
        } catch (e) { att.missing = true; }
      }
    }
    return cards;
  }

  async function applySessionData(data) {
    const norm = normalizeSessionData(data);
    if (!norm.ok) return false;
    state.allCards = norm.allCards;
    state.fileTree = norm.fileTree;
    state.collapsedFolders = norm.collapsedFolders;
    state.savedCardOrder = norm.savedCardOrder;
    state.tagColorOffset = norm.tagColorOffset;
    state.manualTagColors = norm.manualTagColors;
    state.provenanceSession = norm.provenanceSession;
    await restoreAttachmentUrls(state.allCards);
    assignTagColors(state);
    return true;
  }

  async function loadSession() {
    try {
      const def = await platform.defaultFolder();
      state.anchorFolderPath = def.folderPath;
      state.anchorSessionFilePath = def.filePath;

      let prefs = null;
      if (platform.supports('readPrefs')) prefs = await platform.readPrefs();
      state.lastSessionMissing = prefs?.data?.missingSessionFilePath || null;
      if (prefs?.data?.disengagedAt) return false;
      if (prefs?.data?.lastSessionFilePath) {
        state.anchorSessionFilePath = prefs.data.lastSessionFilePath;
        state.anchorFolderPath = prefs.data.lastSessionFolderPath || state.anchorFolderPath;
      }

      const res = await platform.readSession({ folderPath: state.anchorFolderPath, filePath: state.anchorSessionFilePath });
      if (res) {
        if (res.folderPath !== undefined) state.anchorFolderPath = res.folderPath;
        if (res.filePath !== undefined) state.anchorSessionFilePath = res.filePath;
      }
      return await applySessionData(res?.data);
    } catch (e) {
      loadFailed = true;
      setRStatus('SESSION LOAD ERROR · STARTING FRESH');
      return false;
    }
  }

  function resetAnchorWorkspace() {
    const folderPath = state.anchorFolderPath;
    const filePath = state.anchorSessionFilePath;
    Object.assign(state, createState());
    state.anchorFolderPath = folderPath;
    state.anchorSessionFilePath = filePath;
    ['folder-input', 'file-input', 'image-input', 'anchor-search'].forEach((id) => { const el = $(id); if (el) el.value = ''; });
    $('search-wrap')?.classList.remove('has-query');
    const meta = $('file-meta'); if (meta) meta.innerHTML = '// NO SESSION LOADED';
    setSessionLoaded(false);
    const nc = $('node-count'); if (nc) nc.textContent = '0';
    const chips = $('tag-chips'); if (chips) chips.innerHTML = '';
    buildTagFilter(state, ctrl);
    buildFolderTree(state, ctrl);
    resetDetailPanel();
    ctrl.closeRawPreview();
    render(state, ctrl);
  }

  async function clearAnchorStation() {
    // Asked even with nothing on screen: after a disengage or a failed load the file is still there, and CLEAR removes it.
    if (typeof confirm === 'function' && !confirm(`Clear this session (${state.allCards.length} anchors)? Its file is removed too.`)) return;
    resetAnchorWorkspace();
    try {
      await platform.clearSession({ folderPath: state.anchorFolderPath, filePath: state.anchorSessionFilePath });
      setRStatus('ANCHOR STATION CLEARED');
    } catch (e) { setRStatus('CLEAR ERROR · SESSION STILL ON DISK'); }
  }

  // ── panels / preview ───────────────────────────────────────────────────────
  function toggleLPanel() {
    state.lpanelCollapsed = !state.lpanelCollapsed;
    $('lpanel')?.classList.toggle('collapsed', state.lpanelCollapsed);
    const r = $('lresizer'); if (r) r.style.display = state.lpanelCollapsed ? 'none' : '';
    const t = $('lexpand-tab'); if (t) t.style.display = state.lpanelCollapsed ? 'flex' : 'none';
    const b = $('lcollapse-btn'); if (b) b.textContent = state.lpanelCollapsed ? '›' : '‹';
  }
  function toggleRPanel() {
    state.rpanelCollapsed = !state.rpanelCollapsed;
    $('rpanel')?.classList.toggle('collapsed', state.rpanelCollapsed);
    const r = $('rresizer'); if (r) r.style.display = state.rpanelCollapsed ? 'none' : '';
    const t = $('rexpand-tab'); if (t) t.style.display = state.rpanelCollapsed ? 'flex' : 'none';
    const b = $('rcollapse-btn'); if (b) b.textContent = state.rpanelCollapsed ? '‹' : '›';
  }
  function closeRawPreview() {
    state.previewEditingCardId = null;
    const p = $('raw-preview');
    if (!p) return;
    p.classList.remove('show'); p.classList.remove('editing');
    p.setAttribute('aria-hidden', 'true');
  }
  function handleSessionClick() {
    if ($('session-loader')?.classList.contains('session-loaded')) { disengageAnchorSession(); return; }
    chooseAnchorSession();
  }

  // ═══ 3b-2: mutation handlers (ported from v1.0.0, rewired to state+core+platform) ═══

  // ── session chooser / disengage (src:3058 / 3101) ──────────────────────────
  async function rememberAnchorSession() {
    if (!platform.supports('writePrefs') || !state.anchorSessionFilePath) return;
    await platform.writePrefs({ data: {
      lastSessionFilePath: state.anchorSessionFilePath,
      lastSessionFolderPath: state.anchorFolderPath,
      updatedAt: new Date().toISOString(),
    } });
  }
  async function forgetAnchorSession() {
    if (!platform.supports('writePrefs')) return;
    await platform.writePrefs({ data: { disengagedAt: new Date().toISOString() } });
  }
  async function chooseAnchorSession() {
    if (!platform.supports('chooseSession')) { setRStatus('SESSION LOADER REQUIRES HOST'); return; }
    try {
      const result = await platform.chooseSession();
      if (!result) { setRStatus('SESSION LOAD CANCELLED'); return; }
      if (!result.data || !Array.isArray(result.data.allCards)) { setRStatus('SESSION LOAD ERROR · INVALID JSON'); return; }
      state.anchorFolderPath = result.folderPath;
      state.anchorSessionFilePath = result.filePath;
      state.lastSessionMissing = null;
      await rememberAnchorSession();
      await applySessionData(result.data);
      state.activeFilter = 'ALL'; state.activeFolder = null; state.activeFile = null;
      state.flagView = false; state.selectedIdx = -1; state.searchQuery = '';
      const s = $('anchor-search'); if (s) s.value = '';
      $('search-wrap')?.classList.remove('has-query');
      init();
      setSessionLoaded(true);
      setRStatus(`SESSION LOADED · ${result.fileName || 'ANCHOR JSON'} · ${state.allCards.length} ANCHORS`);
    } catch (e) { setRStatus('SESSION LOAD ERROR · CHECK JSON FILE'); }
  }
  async function disengageAnchorSession() {
    let confirmed = false;
    if (platform.supports('confirmDisengage')) {
      const r = await platform.confirmDisengage();
      confirmed = Boolean(r?.confirmed);
    } else {
      confirmed = (typeof confirm === 'function') ? confirm('Do you wish to disengage the current Anchor session?') : true;
    }
    if (!confirmed) { setRStatus('SESSION DISENGAGE CANCELED'); return; }
    try {
      if (state.allCards.length) await saveSessionNow();
      await forgetAnchorSession();
      state.anchorSessionFilePath = null;
      resetAnchorWorkspace();
      setRStatus('ANCHOR SESSION DISENGAGED');
    } catch (e) { setRStatus('DISENGAGE ERROR · SESSION STILL ACTIVE'); }
  }

  // ── shared edit helpers (src:2628-2653) ────────────────────────────────────
  function rebuildFileTreeFromCards() {
    const next = {};
    state.allCards.forEach((card) => {
      if (!next[card.folder]) next[card.folder] = { display: card.folderDisplay || card.folder || 'ROOT', files: {} };
      next[card.folder].files[card.source] = (next[card.folder].files[card.source] || 0) + 1;
    });
    state.fileTree = next;
  }
  function editableText(el) { return (el?.innerText || '').replace(/ /g, ' '); }
  function mergeEditedAttachments(previousAttachments, nextContent) {
    const previous = Array.isArray(previousAttachments) ? previousAttachments : [];
    return imageRefsFromContent(nextContent).map((next) => {
      const existing = previous.find((item) => item.type === 'image' && item.original === next.original && item.token === next.token && item.assetPath);
      return existing ? { ...next, ...existing, token: next.token, original: next.original } : next;
    });
  }
  function applyCardEdit(card, nextTitle, editedContent) {
    const nextContent = syncDisplayTitleAnchor(editedContent, nextTitle);
    card.title = nextTitle;
    card.content = nextContent;
    card.tags = tagsFromContent(nextContent);
    card.attachments = mergeEditedAttachments(card.attachments, nextContent);
    rebuildFileTreeFromCards();
    return card;
  }

  // Title resolution shared by inline + preview edit: a changed typed title wins,
  // else the body's anchor title, else the typed title, else the existing one.
  function resolveEditedTitle(card, typedTitle, editedContent) {
    const bodyTitle = anchorTitleFromBlock(editedContent);
    return (typedTitle && typedTitle !== card.title) ? typedTitle : (bodyTitle || typedTitle || card.title);
  }

  // ── delete / flag (src:2584-2724) ──────────────────────────────────────────
  function deleteCard(event, cardIdx) {
    event?.stopPropagation?.();
    if (cardIdx < 0 || cardIdx >= state.allCards.length) return;
    state.allCards.splice(cardIdx, 1);
    rebuildFileTreeFromCards();
    state.selectedIdx = -1;
    resetDetailPanel();
    if (state.activeFolder && !state.fileTree[state.activeFolder]) { state.activeFolder = null; state.activeFile = null; }
    if (state.activeFolder && state.activeFile && !state.fileTree[state.activeFolder].files[state.activeFile]) state.activeFile = null;
    init();
    setRStatus(`ANCHOR CLEARED · ${state.allCards.length} ANCHORS`);
  }
  function deleteFile(event, folderKey, fileName) {
    event?.stopPropagation?.();
    const count = state.allCards.filter((c) => c.folder === folderKey && c.source === fileName).length;
    if (!count) return;
    if (typeof confirm === 'function' && !confirm(`Remove "${fileName}" and its ${count} anchor${count !== 1 ? 's' : ''} from this session?`)) return;
    state.allCards = state.allCards.filter((c) => !(c.folder === folderKey && c.source === fileName));
    rebuildFileTreeFromCards();
    state.selectedIdx = -1;
    resetDetailPanel();
    closeRawPreview();
    if (state.activeFolder === folderKey && state.activeFile === fileName) state.activeFile = null;
    if (state.activeFolder === folderKey && !state.fileTree[folderKey]) { state.activeFolder = null; state.activeFile = null; }
    init();
    setRStatus(`FILE REMOVED · ${fileName} · ${state.allCards.length} ANCHORS`);
  }
  function toggleCardFlag(event, cardIdx) {
    event?.stopPropagation?.();
    if (cardIdx < 0 || cardIdx >= state.allCards.length) return;
    state.allCards[cardIdx].flagged = !state.allCards[cardIdx].flagged;
    const label = state.allCards[cardIdx].flagged ? 'FLAGGED' : 'UNFLAGGED';
    applyFilter();
    autosave();
    setRStatus(`${label} · ${state.allCards[cardIdx]?.title || 'NOTE CARD'}`);
  }

  // ── inline edit (src:2612-2703) ────────────────────────────────────────────
  function requestInlineEdit(event, cardIdx) {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    if (cardIdx < 0 || cardIdx >= state.allCards.length) return;
    const card = state.allCards[cardIdx];
    if (typeof confirm === 'function' && !confirm(`Edit anchor "${card.title || 'Untitled'}"?`)) return;
    state.inlineEditingCardId = card.id;
    state.selectedIdx = state.filtered.findIndex((c) => c.id === card.id);
    closeRawPreview();
    render(state, ctrl);
    setTimeout(() => $(`inline-edit-content-${card.id}`)?.focus(), 0);
    setRStatus('INLINE ANCHOR EDIT');
  }
  function saveInlineEdit(event, cardIdx) {
    event?.stopPropagation?.();
    if (cardIdx < 0 || cardIdx >= state.allCards.length) return;
    const card = state.allCards[cardIdx];
    const editedContent = editableText($(`inline-edit-content-${card.id}`)).replace(/^\n+|\n+$/g, '');
    const typedTitle = editableText($(`inline-edit-title-${card.id}`)).trim();
    const nextTitle = resolveEditedTitle(card, typedTitle, editedContent);
    applyCardEdit(card, nextTitle, editedContent);
    state.inlineEditingCardId = null;
    applyFilter();
    state.selectedIdx = state.filtered.findIndex((c) => c.id === card.id);
    render(state, ctrl);
    if (state.selectedIdx >= 0) selectCard(state.selectedIdx); else resetDetailPanel();
    autosave();
    setRStatus(`ANCHOR EDIT SAVED · ${card.title}`);
  }
  function cancelInlineEdit(event) {
    event?.stopPropagation?.();
    if (!state.inlineEditingCardId) return;
    state.inlineEditingCardId = null;
    render(state, ctrl);
    setRStatus('ANCHOR EDIT CANCELED');
  }
  function saveActiveEdit() {
    if (state.inlineEditingCardId) {
      const cardIdx = state.allCards.findIndex((c) => c.id === state.inlineEditingCardId);
      if (cardIdx >= 0) { saveInlineEdit(null, cardIdx); return true; }
    }
    if (state.previewEditingCardId) { savePreviewEdit(null); return true; }
    return false;
  }

  // ── raw preview + preview edit (src:2788-2869) ─────────────────────────────
  function openCardPreview(event, index) {
    event?.stopPropagation?.();
    if (state.inlineEditingCardId && state.filtered[index]?.id === state.inlineEditingCardId) return;
    state.selectedIdx = index;
    render(state, ctrl);
    openPreviewForCard(state.filtered[index]);
  }
  function openPreviewForCard(c) {
    if (!c) return;
    const preview = $('raw-preview');
    if (!preview) return;
    const isEditing = state.previewEditingCardId === c.id;
    const titleEl = $('raw-preview-title');
    if (titleEl) { titleEl.textContent = c.title || '// RAW ANCHOR'; titleEl.contentEditable = isEditing ? 'true' : 'false'; }
    const metaEl = $('raw-preview-meta');
    if (metaEl) metaEl.textContent = `${c.source} · ${c.content.length} CHARS`;
    const bodyEl = $('raw-preview-body');
    if (bodyEl) { bodyEl.contentEditable = isEditing ? 'true' : 'false'; bodyEl.innerHTML = isEditing ? esc(c.content || '') : renderCardBody(c); }
    preview.classList.toggle('editing', isEditing);
    preview.classList.add('show');
    preview.setAttribute('aria-hidden', 'false');
    setRStatus(isEditing ? 'PREVIEW ANCHOR EDIT' : 'ANCHOR PREVIEW OPEN');
  }
  function requestPreviewEdit(event) {
    event?.preventDefault?.();
    if (event?.target?.closest?.('button')) return;
    if (state.selectedIdx < 0 || !state.filtered[state.selectedIdx]) return;
    const card = state.filtered[state.selectedIdx];
    if (typeof confirm === 'function' && !confirm(`Edit anchor "${card.title || 'Untitled'}"?`)) return;
    state.previewEditingCardId = card.id;
    openPreviewForCard(card);
    setTimeout(() => $('raw-preview-body')?.focus(), 0);
  }
  function savePreviewEdit(event) {
    event?.stopPropagation?.();
    if (!state.previewEditingCardId) return;
    const cardIdx = state.allCards.findIndex((c) => c.id === state.previewEditingCardId);
    if (cardIdx < 0) return;
    const card = state.allCards[cardIdx];
    const editedContent = editableText($('raw-preview-body')).replace(/^\n+|\n+$/g, '');
    const typedTitle = editableText($('raw-preview-title')).trim();
    const nextTitle = resolveEditedTitle(card, typedTitle, editedContent);
    applyCardEdit(card, nextTitle, editedContent);
    state.previewEditingCardId = null;
    applyFilter();
    state.selectedIdx = state.filtered.findIndex((c) => c.id === card.id);
    render(state, ctrl);
    if (state.selectedIdx >= 0) selectCard(state.selectedIdx);
    autosave();
    openPreviewForCard(card);
    setRStatus(`ANCHOR EDIT SAVED · ${card.title}`);
  }
  function cancelPreviewEdit(event) {
    event?.stopPropagation?.();
    if (!state.previewEditingCardId) return;
    const card = state.allCards.find((c) => c.id === state.previewEditingCardId);
    state.previewEditingCardId = null;
    openPreviewForCard(card);
    setRStatus('ANCHOR EDIT CANCELED');
  }

  // ── card drag-reorder (src:2499-2568) ──────────────────────────────────────
  function bindCardDragHandlers() {
    document.querySelectorAll('.acard').forEach((card) => {
      card.addEventListener('dragstart', onCardDragStart);
      card.addEventListener('dragover', onCardDragOver);
      card.addEventListener('dragleave', onCardDragLeave);
      card.addEventListener('drop', onCardDrop);
      card.addEventListener('dragend', onCardDragEnd);
    });
  }
  function onCardDragStart(event) {
    if (event.target.closest('.acard-action')) { event.preventDefault(); return; }
    state.dragCardId = event.currentTarget.dataset.cardId;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/prism-anchor-card', state.dragCardId);
    event.currentTarget.classList.add('dragging');
  }
  function onCardDragOver(event) {
    if (!state.dragCardId || event.currentTarget.dataset.cardId === state.dragCardId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    event.currentTarget.classList.add('drag-over');
  }
  function onCardDragLeave(event) { event.currentTarget.classList.remove('drag-over'); }
  function onCardDrop(event) {
    event.preventDefault();
    const targetId = event.currentTarget.dataset.cardId;
    event.currentTarget.classList.remove('drag-over');
    if (!state.dragCardId || state.dragCardId === targetId) return;
    moveVisibleCard(state.dragCardId, targetId);
  }
  function onCardDragEnd() {
    document.querySelectorAll('.acard.dragging, .acard.drag-over').forEach((el) => el.classList.remove('dragging', 'drag-over'));
    state.dragCardId = null;
  }
  function moveVisibleCard(sourceId, targetId) {
    const orderedVisible = [...state.filtered];
    const from = orderedVisible.findIndex((c) => c.id === sourceId);
    const to = orderedVisible.findIndex((c) => c.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = orderedVisible.splice(from, 1);
    orderedVisible.splice(to, 0, moved);
    const visibleBySlot = orderedVisible.values();
    const visibleIds = new Set(state.filtered.map((c) => c.id));
    state.allCards = state.allCards.map((card) => (visibleIds.has(card.id) ? visibleBySlot.next().value : card));
    state.savedCardOrder = cardOrderIds(state.allCards);
    applyFilter();
    state.selectedIdx = state.filtered.findIndex((c) => c.id === moved.id);
    render(state, ctrl);
    autosave();
    setRStatus(`CARD ORDER SAVED · ${state.allCards.length} ANCHORS`);
  }

  // ── tag-color popover (src:1638-1706) ──────────────────────────────────────
  function repaintTagColors() {
    buildTagFilter(state, ctrl);
    buildTagChips(state, ctrl);
    render(state, ctrl);
    if (state.selectedIdx >= 0 && state.filtered[state.selectedIdx]) updateDetailPanel(state, state.filtered[state.selectedIdx], state.selectedIdx);
  }
  function toggleTagColorPopover(event) {
    event?.stopPropagation?.();
    state.tagColorPopoverOpen = !state.tagColorPopoverOpen;
    renderTagColorPopover(state);
  }
  function closeTagColorPopover() {
    if (!state.tagColorPopoverOpen) return;
    state.tagColorPopoverOpen = false;
    renderTagColorPopover(state);
  }
  function setManualTagColor(tag, color) {
    const key = normalizeTagKey(tag);
    if (!key || !TAG_COLORS.includes(color)) return;
    state.manualTagColors[key] = color;
    repaintTagColors();
    renderTagColorPopover(state);
    autosave();
  }
  function clearManualTagColor(tag) {
    const key = normalizeTagKey(tag);
    if (!key) return;
    delete state.manualTagColors[key];
    repaintTagColors();
    renderTagColorPopover(state);
    autosave();
  }

  // ── image resolve (src:2066-2159) ──────────────────────────────────────────
  function fileRelPath(file) { return file.webkitRelativePath || file.name; }
  function normalizeAssetKey(value) {
    let key = String(value || '').trim().replace(/^<|>$/g, '').replace(/\\/g, '/');
    key = key.replace(/[?#].*$/, '');
    try { key = decodeURIComponent(key); } catch (e) {}
    const parts = [];
    key.replace(/^\/+/, '').split('/').forEach((part) => {
      if (!part || part === '.') return;
      if (part === '..') {
        if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
        else parts.push(part);
        return;
      }
      parts.push(part);
    });
    return parts.join('/').toLowerCase();
  }
  function withoutTopFolder(value) {
    const parts = normalizeAssetKey(value).split('/').filter(Boolean);
    return parts.length > 1 ? parts.slice(1).join('/') : parts.join('/');
  }
  function addImageIndexEntry(map, key, file) {
    const normalized = normalizeAssetKey(key);
    if (!normalized) return;
    if (!map.has(normalized)) map.set(normalized, file);
    else if (map.get(normalized) !== file) map.set(normalized, null);
  }
  function buildImageFileIndex(fileList) {
    const byPath = new Map();
    const byName = new Map();
    const files = [...fileList].filter((file) => IMAGE_FILE_RE.test(file.name));
    files.forEach((file) => {
      const relPath = fileRelPath(file);
      addImageIndexEntry(byPath, relPath, file);
      addImageIndexEntry(byPath, withoutTopFolder(relPath), file);
      addImageIndexEntry(byName, file.name, file);
    });
    return { byPath, byName, size: files.length };
  }
  function findImageFile(original, imageIndex, card = null) {
    const originalKey = normalizeAssetKey(original);
    const candidates = [originalKey];
    const sourcePath = normalizeAssetKey(card?.sourcePath || '');
    if (sourcePath) {
      const sourceDir = sourcePath.split('/').slice(0, -1).join('/');
      const sourceWithoutTop = withoutTopFolder(sourcePath);
      const sourceDirWithoutTop = sourceWithoutTop.split('/').slice(0, -1).join('/');
      candidates.unshift(normalizeAssetKey(`${sourceDir}/${originalKey}`));
      candidates.push(normalizeAssetKey(`${sourceDirWithoutTop}/${originalKey}`));
    }
    for (const key of [...new Set(candidates.filter(Boolean))]) {
      const exact = imageIndex.byPath.get(key);
      if (exact) return exact;
    }
    const fileName = originalKey.split('/').pop();
    return imageIndex.byName.get(fileName) || null;
  }
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (event) => resolve(event.target.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
  function resolveImageReference(event, cardId, original) {
    event?.stopPropagation?.();
    state.pendingImageResolve = { cardId, original };
    const input = $('image-input');
    if (input) { input.value = ''; input.click(); }
    setRStatus(`RESOLVE IMAGE · ${original}`);
  }
  async function resolveImageFiles(fileList, options = {}) {
    const { sourceRoot = null, skipInit = false, quiet = false } = options;
    const canCopyVaultAsset = Boolean(sourceRoot) && platform.supports('copyAsset');
    if (!canCopyVaultAsset && !platform.supports('writeAsset')) {
      if (!quiet) setRStatus('IMAGE IMPORT REQUIRES HOST');
      return { resolved: 0, failed: 0 };
    }
    const imageIndex = buildImageFileIndex(fileList || []);
    if (!imageIndex.size) {
      if (!quiet) setRStatus('NO MATCHING IMAGES FOUND');
      return { resolved: 0, failed: 0 };
    }
    const targetCardId = state.pendingImageResolve?.cardId || null;
    const targetOriginal = state.pendingImageResolve?.original || null;
    let resolved = 0;
    let failed = 0;
    for (const card of state.allCards) {
      if (targetCardId && card.id !== targetCardId) continue;
      const attachments = Array.isArray(card.attachments) ? card.attachments : imageRefsFromContent(card.content || '');
      for (const attachment of attachments) {
        if (attachment.type !== 'image' || attachment.assetPath) continue;
        if (targetOriginal && attachment.original !== targetOriginal) continue;
        let file = findImageFile(attachment.original, imageIndex, card);
        if (!file && targetOriginal && imageIndex.size === 1) {
          file = [...imageIndex.byName.values()].find(Boolean) || null;
        }
        if (!file) continue;
        try {
          const assetArgs = { folderPath: state.anchorFolderPath, assetPath: `${card.id}/${file.name}`, fileName: file.name };
          const result = canCopyVaultAsset && file.sourcePath
            ? await platform.copyAsset({ ...assetArgs, sourceRoot, sourcePath: file.sourcePath })
            : await platform.writeAsset({ ...assetArgs, dataUrl: await readFileAsDataUrl(file) });
          state.anchorFolderPath = result.folderPath;
          Object.assign(attachment, { fileName: file.name, assetPath: result.assetPath, url: result.url, missing: false });
          resolved++;
        } catch (error) {
          attachment.missing = true;
          failed++;
        }
      }
      card.attachments = attachments;
    }
    state.pendingImageResolve = null;
    const input = $('image-input'); if (input) input.value = '';
    if (resolved && !skipInit) init({ preserveView: true });
    if (!quiet) {
      if (resolved) setRStatus(`RESOLVED ${resolved} IMAGE${resolved !== 1 ? 'S' : ''}${failed ? ` · ${failed} FAILED` : ''}`);
      else setRStatus(failed ? `IMAGE IMPORT FAILED · ${failed} FILE${failed !== 1 ? 'S' : ''}` : 'NO MATCHING IMAGES FOUND');
    }
    return { resolved, failed };
  }

  // ── export + provenance finalize (src:3125 / 3147) ─────────────────────────
  async function exportAnchorCards() {
    if (!state.allCards.length) { setRStatus('EXPORT READY · NO ANCHORS LOADED'); return; }
    if (!platform.supports('exportCards')) { setRStatus('EXPORT REQUIRES HOST'); return; }
    try {
      const result = await platform.exportCards({ cards: state.allCards });
      if (!result || result.canceled) { setRStatus('EXPORT CANCELED'); return; }
      state.lastAnchorExportPath = result.folderPath || null;
      setRStatus(`EXPORTED ${result.exportedCount} ANCHOR${result.exportedCount !== 1 ? 'S' : ''}`);
    } catch (e) { setRStatus(`EXPORT ERROR · ${e?.message || 'CHECK FOLDER ACCESS'}`); }
  }
  async function finalizeAnchorProvenance() {
    if (!state.provenanceSession || state.provenanceSession.finalized_at) { setRStatus('NO ACTIVE PROVENANCE SESSION'); return; }
    const payload = finalizeProvenance(state.provenanceSession, { allCards: state.allCards, exportDestination: state.lastAnchorExportPath, now: new Date() });
    if (!platform.supports('writeProvenanceSession')) { state.provenanceSession = payload; setRStatus('PROVENANCE REQUIRES HOST'); return; }
    try {
      const result = await platform.writeProvenanceSession({ folderPath: state.anchorFolderPath, data: payload });
      state.anchorFolderPath = result.folderPath || state.anchorFolderPath;
      state.provenanceSession = payload;
      setRStatus(`PROVENANCE SAVED · ${Math.round((payload.elapsed_seconds || 0) / 60)} MIN · ${state.allCards.length} ANCHORS`);
      // The record is finished, so the session file must stop carrying it as the open one.
      saveSessionNow().catch(() => setRStatus(`SYNC ERROR · ${state.allCards.length} ANCHORS IN MEMORY`));
    } catch (e) { setRStatus(`PROVENANCE ERROR · ${e?.message || 'CHECK JSON WRITE'}`); }
  }

  async function boot() {
    if (await loadSession()) {
      init();
      setSessionLoaded(true);
      setRStatus(`${missingNote()}LOCAL SESSION RESTORED · ${state.allCards.length} ANCHORS`);
    } else if (!loadFailed) {                      // a failed load keeps its own message on screen
      setRStatus(`${missingNote()}LOCAL FILE READY · LOAD SESSION OR IMPORT .MD`);
    }
  }

  // ── assemble controller ────────────────────────────────────────────────────
  Object.assign(ctrl, {
    state, platform,
    // render / filter / nav
    init, applyFilter, selectCard, setCols, toggleFlagView,
    selectTag, selectFolder, selectFile, toggleChip, toggleFolderCollapse,
    onSearchInput, onSearchClear, ingestFiles, ingestMarkdownSources, requestFolderImport,
    autosave, saveSessionNow, loadSession, applySessionData,
    clearAnchorStation, resetAnchorWorkspace,
    toggleLPanel, toggleRPanel, closeRawPreview, handleSessionClick,
    setRStatus, boot,
    // 3b-2: card mutations (ported from v1.0.0)
    bindCardDragHandlers, moveVisibleCard,
    openCardPreview, requestInlineEdit, toggleCardFlag, deleteCard, deleteFile,
    cancelInlineEdit, saveInlineEdit, saveActiveEdit,
    savePreviewEdit, cancelPreviewEdit, requestPreviewEdit,
    resolveImageReference, resolveImageFiles,
    exportAnchorCards, finalizeAnchorProvenance,
    toggleTagColorPopover, closeTagColorPopover, setManualTagColor, clearManualTagColor,
    // session chooser / disengage
    chooseAnchorSession, disengageAnchorSession,
  });

  return ctrl;
}
