// ═══════════════════════════════════════════════
// core/provenance.js — wall-clock "human structuring" timer (pure math)
//
// Phase 3a extraction from anchor-station-v1.0.0.html
// (localStamp 1871, provenanceSessionId 1880, wordCount 1884, sourceLabel 1888,
//  startAnchorProvenance 1894, recordProvenanceSourceRead 1950, finalize 3147).
// FAITHFUL math. Excluded (stays in ui/platform): setRStatus, setFinalizeProvenanceTip,
// window.prismAnchor.writeProvenanceSession. All state is passed in/out explicitly.
// ═══════════════════════════════════════════════

// ── Terminology ─────────────────────────────────────────────────────────────
// "node" here == an anchor == a card — one object, three names by context:
//   anchor : the unit Anchor Station extracts (the user-facing term)
//   card   : how the UI renders it (ui/render.js)
//   node   : provenance + downstream-graph term — Anchor Readr renders each
//            anchor as a node. The nodes_*/*_node_count fields below count
//            anchors; "node" is kept to speak the graph's language.
// ─────────────────────────────────────────────────────────────────────────────

// src:1871
export function localStamp(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
    + '_' + [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join('');
}

// src:1880
export function provenanceSessionId(date = new Date()) {
  return `anchor_${localStamp(date)}`;
}

// src:1884
export function wordCount(text) {
  return (String(text || '').trim().match(/\S+/g) || []).length;
}

// src:1888
export function sourceLabel(files) {
  if (!files.length) return 'unknown';
  if (files.length === 1) return files[0].name || 'unknown';
  return `${files.length} markdown files`;
}

// src:1901 — the "new session" object literal from startAnchorProvenance.
export function createProvenanceSession({ files = [], initialNodeCount = 0, now = new Date() } = {}) {
  return {
    schema_version: 1,
    system: 'PRISM Anchor Station',
    feature: 'anchor_provenance_mvp',
    tracking_mode: 'wall_clock_manual_finalize',
    timer_visible: false,
    session_id: provenanceSessionId(now),
    source_file: sourceLabel(files),
    source_files: [],
    started_at: now.toISOString(),
    imported_at: now.toISOString(),
    finalized_at: null,
    elapsed_seconds: null,
    initial_node_count: initialNodeCount,
    nodes_finalized: null,
    nodes_created_in_session: null,
    source_word_count: 0,
    source_byte_count: 0,
    export_destination: null,
  };
}

// src:1926 — register source files (dedup by relative_path); mutates + returns session (faithful).
export function addProvenanceSources(session, files = []) {
  files.forEach(file => {
    const relPath = file.webkitRelativePath || file.name;
    if (session.source_files.some(source => source.relative_path === relPath)) return;
    session.source_files.push({
      name: file.name,
      relative_path: relPath,
      size_bytes: file.size || 0,
      last_modified: file.lastModified ? new Date(file.lastModified).toISOString() : null,
      word_count: null,
      nodes_created: null,
    });
    session.source_byte_count += file.size || 0;
  });
  session.source_file = session.source_files.length === 1
    ? session.source_files[0].name
    : `${session.source_files.length} markdown files`;
  return session;
}

// src:1950 — record per-file word/node counts after a read.
export function recordSourceRead(session, relPath, text, cardsCount) {
  if (!session || session.finalized_at) return session;
  const source = session.source_files.find(entry => entry.relative_path === relPath);
  if (source) {
    source.word_count = wordCount(text);
    source.nodes_created = cardsCount;
  }
  session.source_word_count = session.source_files.reduce((sum, entry) => sum + (entry.word_count || 0), 0);
  return session;
}

// src:3153 — compute the finalized payload (pure; does not mutate the input session).
export function finalizeProvenance(session, { allCards = [], exportDestination = null, now = new Date() } = {}) {
  const startedAt = new Date(session.started_at);
  const elapsedSeconds = Math.max(0, Math.round((now - startedAt) / 1000));
  const nodesCreated = Math.max(0, allCards.length - (session.initial_node_count || 0));
  return {
    ...session,
    finalized_at: now.toISOString(),
    elapsed_seconds: elapsedSeconds,
    elapsed_minutes: Number((elapsedSeconds / 60).toFixed(2)),
    nodes_finalized: allCards.length,
    nodes_created_in_session: nodesCreated,
    source_count: session.source_files.length,
    source_word_count: session.source_files.reduce((sum, entry) => sum + (entry.word_count || 0), 0),
    export_destination: exportDestination,
    card_ids: allCards.map(card => card.id),
    card_titles: allCards.map(card => card.title),
  };
}
