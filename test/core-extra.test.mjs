// Phase 3a verification — filter + provenance, against the sample session in test/helpers/sample.mjs.
//   node test/core-extra.test.mjs
import { filterCards, flaggedCardCount, resolveFlagView } from '../src/core/filter.js';
import { buildSessionPayload, normalizeSessionData } from '../src/core/session.js';
import {
  localStamp, provenanceSessionId, wordCount, sourceLabel,
  createProvenanceSession, addProvenanceSources, recordSourceRead, finalizeProvenance,
} from '../src/core/provenance.js';
import { sampleSession } from './helpers/sample.mjs';

let passed = 0, failed = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`  ✓ ${name}${extra ? '  ' + extra : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${extra ? '  ' + extra : ''}`); }
};

// load the sample cards
const cards = normalizeSessionData(sampleSession()).allCards;

// ── 1. filterCards on the sample data ───────────────────────────────────────
console.log(`\n[1] filterCards — ${cards.length} sample cards`);
ok('no filters → returns everything', filterCards(cards, {}).length === cards.length);

const folder = cards.find(c => c.folder)?.folder;
const byFolder = filterCards(cards, { activeFolder: folder });
ok('folder filter keeps only that folder', folder && byFolder.length > 0 && byFolder.every(c => c.folder === folder), `→ "${folder}" : ${byFolder.length}`);

const file = cards.find(c => c.source)?.source;
const byFile = filterCards(cards, { activeFile: file });
ok('file filter keeps only that source', file && byFile.length > 0 && byFile.every(c => c.source === file));

const tag = cards.find(c => (c.tags || []).length)?.tags[0];
if (tag) {
  const byTag = filterCards(cards, { activeFilter: tag });
  ok('tag filter keeps only cards with that tag', byTag.length > 0 && byTag.every(c => c.tags.includes(tag)), `→ #${tag} : ${byTag.length}`);
} else { ok('tag filter (no tags in dataset → skipped)', true); }

const term = (cards[0].title.split(/\s+/)[0] || 'a').toLowerCase();
const bySearch = filterCards(cards, { searchQuery: term });
ok('search matches across fields', bySearch.length > 0 && bySearch.every(c =>
  [c.title, c.content, c.source, c.folderDisplay, c.folder, ...(c.tags || [])].join('\n').toLowerCase().includes(term)));
ok('search predicate order: ALL+folder+search composes', (() => {
  const r = filterCards(cards, { activeFolder: folder, searchQuery: term });
  return r.every(c => c.folder === folder);
})());

// flag behavior
const flaggedSet = cards.map((c, i) => i % 7 === 0 ? { ...c, flagged: true } : { ...c, flagged: false });
const onlyFlagged = filterCards(flaggedSet, { flagView: true });
ok('flagView keeps only flagged', onlyFlagged.length === flaggedCardCount(flaggedSet) && onlyFlagged.every(c => c.flagged));
ok('resolveFlagView false when none flagged', resolveFlagView(true, cards.map(c => ({ ...c, flagged: false }))) === false);
ok('flagView with none flagged → falls back to full set', filterCards(cards.map(c => ({ ...c, flagged: false })), { flagView: true }).length === cards.length);

// ── 2. provenance helpers (deterministic) ───────────────────────────────────
console.log('\n[2] provenance — pure helpers');
const D = new Date('2026-05-23T03:09:05');
ok('localStamp format', localStamp(D) === '2026-05-23_030905', `→ ${localStamp(D)}`);
ok('provenanceSessionId format', provenanceSessionId(D) === 'anchor_2026-05-23_030905');
ok('wordCount', wordCount('  hello   world\nfoo ') === 3);
ok('sourceLabel 0/1/many', sourceLabel([]) === 'unknown' && sourceLabel([{ name: 'a.md' }]) === 'a.md' && sourceLabel([{}, {}, {}]) === '3 markdown files');

// ── 3. provenance session lifecycle ─────────────────────────────────────────
console.log('\n[3] provenance — session lifecycle math');
const start = new Date('2026-05-23T03:00:00');
const sess = createProvenanceSession({ files: [{ name: 'Notes 1.md' }, { name: 'Notes 2.md' }], initialNodeCount: 200, now: start });
ok('createProvenanceSession captures initial node count', sess.initial_node_count === 200 && sess.finalized_at === null);
ok('session_id derived from start time', sess.session_id === 'anchor_2026-05-23_030000');

addProvenanceSources(sess, [
  { name: 'Notes 1.md', webkitRelativePath: 'vault/Notes 1.md', size: 1000, lastModified: 0 },
  { name: 'Notes 1.md', webkitRelativePath: 'vault/Notes 1.md', size: 1000 }, // dup → ignored
  { name: 'Notes 2.md', webkitRelativePath: 'vault/Notes 2.md', size: 500 },
]);
ok('addProvenanceSources dedups by relative_path', sess.source_files.length === 2);
ok('byte count accumulates (dedup-safe)', sess.source_byte_count === 1500);
ok('source_file label reflects count', sess.source_file === '2 markdown files');

recordSourceRead(sess, 'vault/Notes 1.md', 'one two three four', 5);
const first = sess.source_files.find(s => s.relative_path === 'vault/Notes 1.md');
ok('recordSourceRead sets per-file word/node counts', first.word_count === 4 && first.nodes_created === 5);
ok('source_word_count aggregates', sess.source_word_count === 4);

const end = new Date('2026-05-23T03:25:00'); // 25 min later
const finalCards = Array.from({ length: 215 }, (_, i) => ({ id: 'anchor-' + i, title: 'T' + i }));
const snapshot = JSON.stringify(sess);
const payload = finalizeProvenance(sess, { allCards: finalCards, exportDestination: '/export', now: end });
ok('elapsed_seconds = 25 min', payload.elapsed_seconds === 1500 && payload.elapsed_minutes === 25);
ok('nodes_created_in_session = final - initial', payload.nodes_created_in_session === 15 && payload.nodes_finalized === 215);
ok('card_ids + card_titles captured', payload.card_ids.length === 215 && payload.card_titles.length === 215);
ok('export_destination recorded', payload.export_destination === '/export');
ok('finalizeProvenance does NOT mutate input session', JSON.stringify(sess) === snapshot);

// ── 4. what the saved session holds ─────────────────────────────────────────
console.log('\n[4] session payload — image urls stay out, an open provenance record goes in');
const stored = { type: 'image', fileName: 'a.png', assetPath: 'anchor-1/a.png', url: 'http://127.0.0.1:50001/data/current/assets/anchor-1/a.png', missing: false };
const linked = { type: 'image', url: 'http://example.org/x.png' };   // no stored copy
const inMemory = { allCards: [{ id: 'anchor-1', title: 'A', content: 'c', attachments: [stored, linked] }] };
const saved = buildSessionPayload(inMemory);
ok('a stored image is saved without its url', !('url' in saved.allCards[0].attachments[0]) && saved.allCards[0].attachments[0].assetPath === stored.assetPath);
ok('an attachment with no stored copy keeps its url', saved.allCards[0].attachments[1].url === linked.url);
ok('the card in memory keeps the url for display', inMemory.allCards[0].attachments[0].url === stored.url);
const nextLaunch = buildSessionPayload({ allCards: [{ ...inMemory.allCards[0], attachments: [{ ...stored, url: stored.url.replace('50001', '50002') }, linked] }] });
ok('two launches on two ports save the same content', JSON.stringify({ ...saved, savedAt: 0 }) === JSON.stringify({ ...nextLaunch, savedAt: 0 }));

const open = addProvenanceSources(createProvenanceSession({ now: new Date('2026-05-23T03:00:00') }), [{ name: 'A.md', size: 10 }]);
const withRecord = buildSessionPayload({ allCards: [], provenanceSession: open });
ok('an open provenance record is saved with the session', withRecord.provenanceSession?.session_id === open.session_id);
ok('and comes back on load', normalizeSessionData(JSON.parse(JSON.stringify(withRecord))).provenanceSession?.source_files.length === 1);
ok('a finalized record is not saved again', !('provenanceSession' in buildSessionPayload({ allCards: [], provenanceSession: { ...open, finalized_at: '2026-05-23T03:25:00Z' } })));
ok('a session without a record saves none and loads none', !('provenanceSession' in buildSessionPayload({ allCards: [] })) && normalizeSessionData({ allCards: [] }).provenanceSession === null);

console.log(`\n${failed === 0 ? '✅ ALL GREEN' : '❌ FAILURES'} — ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
