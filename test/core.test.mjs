// Phase 1 verification — runs the extracted core/ against the sample notes in test/helpers/sample.mjs.
// Goal: prove the extraction is behavior-preserving (zero drift from v1.0.0).
//   node test/core.test.mjs
import { parseMD, anchorTitleFromBlock, imageRefsFromContent, hideDisplayTitleAnchor, syncDisplayTitleAnchor } from '../src/core/parser.js';
import { normalizeSessionData, buildSessionPayload, isValidSessionData } from '../src/core/session.js';
import { ensureCardIds, applySavedCardOrder } from '../src/core/model.js';
import { SAMPLE_MD, sampleSession } from './helpers/sample.mjs';

let passed = 0, failed = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { passed++; console.log(`  ✓ ${name}${extra ? '  ' + extra : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${extra ? '  ' + extra : ''}`); }
};

// ── 1. parseMD on the sample anchor file ────────────────────────────────────
console.log('\n[1] parseMD — sample file: Sample Notes');
const md = SAMPLE_MD;
const cards = parseMD(md, 'Sample Notes', 'Sample Vault', 'Sample Vault');

ok('parses a healthy batch of cards', cards.length >= 15, `→ ${cards.length} cards`);
ok('every card has non-empty title + content', cards.every(c => c.title && c.content));
ok('every card id is content-addressed (anchor-*)', cards.every(c => /^anchor-/.test(c.id)));
ok('all ids unique', new Set(cards.map(c => c.id)).size === cards.length);
ok('expected titles present', ['Water Cycle', 'Moon Phases', 'Volcano Diagram'].every(t => cards.some(c => c.title === t)));
ok('YAML header is not parsed as an anchor', !cards.some(c => c.content.includes('title: Sample Notes')));
ok('image embed becomes an attachment', cards.find(c => c.title === 'Volcano Diagram')?.attachments.length === 1);
ok('content is preserved verbatim (source of truth)', cards.every(c => md.includes(c.content.split('\n')[0])));

// ── 2. anchor-title + image-ref + edit round-trips (unit) ───────────────────
console.log('\n[2] anchor/title/image unit checks');
ok("anchorTitleFromBlock('[Hello]\\nbody') === 'Hello'", anchorTitleFromBlock('[Hello]\nbody') === 'Hello');
const refs = imageRefsFromContent('intro ![[diagram.png]] then ![alt](sub/pic.jpg) end');
ok('imageRefsFromContent finds both refs in order', refs.length === 2 && refs[0].original === 'diagram.png' && refs[1].original === 'sub/pic.jpg');
const hidden = hideDisplayTitleAnchor('[Title]\nthe body line');
ok('hideDisplayTitleAnchor strips the title token', !hidden.includes('[Title]') && hidden.includes('the body line'));
const synced = syncDisplayTitleAnchor('[Old]\nbody', 'New');
ok("syncDisplayTitleAnchor rewrites the title token", synced.startsWith('[New]') && !synced.includes('[Old]'));

// ── 3. normalizeSessionData on a saved session ──────────────────────────────
console.log('\n[3] normalizeSessionData — sample session JSON');
const raw = sampleSession();
console.log(`      using: test/helpers/sample.mjs  (${raw.allCards?.length ?? '?'} cards)`);

ok('isValidSessionData true for a saved session', isValidSessionData(raw));
const norm = normalizeSessionData(raw);
ok('normalize ok', norm.ok === true);
ok('card count preserved', norm.allCards.length === raw.allCards.length);
ok('content preserved verbatim for every card', norm.allCards.every((c, i) => c.content === raw.allCards[i].content));
ok('title re-derived from content where an anchor exists', norm.allCards.every(c => typeof c.title === 'string' && c.title.length > 0));
ok('tags + attachments are always arrays', norm.allCards.every(c => Array.isArray(c.tags) && Array.isArray(c.attachments)));
ok('invalid input rejected (mirrors applySessionData=false)', normalizeSessionData({ foo: 1 }).ok === false);

// ── 4. payload round-trip + id/order pipeline ───────────────────────────────
console.log('\n[4] buildSessionPayload round-trip + id/order');
const withIds = ensureCardIds(norm.allCards);
const { cards: ordered, order } = applySavedCardOrder(withIds, norm.savedCardOrder);
const payload = buildSessionPayload({
  allCards: ordered,
  fileTree: norm.fileTree,
  collapsedFolders: norm.collapsedFolders,
  savedCardOrder: order,
  tagColorOffset: norm.tagColorOffset,
  manualTagColors: norm.manualTagColors,
});
const reParsed = JSON.parse(JSON.stringify(payload));
const norm2 = normalizeSessionData(reParsed);
ok('payload is valid session data', isValidSessionData(payload));
ok('round-trip preserves card count', norm2.allCards.length === norm.allCards.length);
ok('round-trip preserves content', norm2.allCards.every((c, i) => c.content === norm.allCards[i].content));
ok('cardOrder covers every card', payload.cardOrder.length === ordered.length);

// ── summary ─────────────────────────────────────────────────────────────────
console.log(`\n${failed === 0 ? '✅ ALL GREEN' : '❌ FAILURES'} — ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
