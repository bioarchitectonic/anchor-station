// Focused display-only hashtag regression checks. No DOM or fixture required.
//   node test/display-tags.test.mjs
import { hideDisplayTags, tagsFromContent } from '../src/core/parser.js';
import { inlineEditBodyHTML, renderCardBody, renderInlineEmphasis } from '../src/ui/render.js';

let passed = 0;
let failed = 0;
const ok = (name, condition) => {
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`); }
};

console.log('\n[display tags] extraction remains independent from presentation');
const raw = '[Catecholamines]\nBody text\n\n#ER #biochem';
ok('tags are still extracted for filters', JSON.stringify(tagsFromContent(raw)) === JSON.stringify(['ER', 'biochem']));
ok('tag-only metadata line is hidden', hideDisplayTags(raw) === '[Catecholamines]\nBody text');
ok('raw content is not mutated', raw.endsWith('#ER #biochem'));

console.log('\n[display tags] inline cleanup and Markdown headings');
const mixed = '# Mechanism:\nBefore #ER and #biochem after\n## Findings';
const visible = hideDisplayTags(mixed);
ok('inline hashtags are hidden cleanly', visible.includes('Before and after') && !visible.includes('#ER') && !visible.includes('#biochem'));
ok('Markdown headings remain visible', visible.includes('# Mechanism:') && visible.includes('## Findings'));

console.log('\n[display tags] card read mode versus edit mode');
const card = {
  id: 'anchor-test',
  title: 'Catecholamines',
  content: raw,
  attachments: [],
};
const readHtml = renderCardBody(card);
const editHtml = inlineEditBodyHTML(card, 0);
ok('read mode hides display title and hashtags', readHtml.includes('Body text') && !readHtml.includes('Catecholamines') && !readHtml.includes('#ER'));
ok('edit mode retains raw hashtags', editHtml.includes('#ER #biochem'));
ok('rendering does not alter stored content', card.content === raw);

console.log('\n[display emphasis] triple-star terms are bold only in read mode');
const emphasisCard = {
  id: 'anchor-emphasis',
  title: 'Emphasis',
  content: '[Emphasis]\nThis is ***important*** and ***scannable***.',
  attachments: [],
};
const emphasisReadHtml = renderCardBody(emphasisCard);
const emphasisEditHtml = inlineEditBodyHTML(emphasisCard, 0);
ok('triple-star terms render as semantic bold',
  emphasisReadHtml.includes('<strong class="anchor-emphasis">important</strong>')
    && emphasisReadHtml.includes('<strong class="anchor-emphasis">scannable</strong>'));
ok('read mode hides the emphasis delimiters', !emphasisReadHtml.includes('***'));
ok('edit mode retains the literal triple-star source', emphasisEditHtml.includes('***important***'));
ok('stored emphasis content remains unchanged', emphasisCard.content.includes('***scannable***'));
ok('unmatched or whitespace-padded delimiters remain literal',
  renderInlineEmphasis('before ***unfinished and *** padded ***')
    === 'before ***unfinished and *** padded ***');
ok('emphasized HTML-looking text remains escaped',
  renderInlineEmphasis('***<img src=x onerror=alert(1)>***')
    === '<strong class="anchor-emphasis">&lt;img src=x onerror=alert(1)&gt;</strong>');

console.log('\n[display tags] attachment fragments are protected');
const token = '![diagram](path/figure.svg#panel-a)';
const imageCard = {
  id: 'anchor-image',
  title: 'Image',
  content: `[Image]\n${token}\n#ER`,
  attachments: [{
    type: 'image',
    token,
    original: 'path/figure.svg#panel-a',
    url: 'asset://figure.svg#panel-a',
  }],
};
const imageHtml = renderCardBody(imageCard);
ok('image token with #fragment still renders', imageHtml.includes('<img class="acard-image"'));
ok('image URL fragment is preserved', imageHtml.includes('asset://figure.svg#panel-a'));
ok('separate metadata tag remains hidden', !imageHtml.includes('#ER'));

console.log('\n[unresolved image] the image name never becomes handler code');
const hostileName = "x'+(globalThis.PWNED=1,'')+'.png";
const hostileHtml = renderCardBody({
  id: 'anchor-hostile',
  title: 'Hostile',
  content: `[Hostile]\n![[${hostileName}]]`,
  attachments: [{ type: 'image', token: `![[${hostileName}]]`, original: hostileName, missing: true }],
});
const handler = hostileHtml.match(/onclick="([^"]*)"/)[1];
ok('click handler is the same constant code for every name',
  handler === 'resolveImageReference(event, this.dataset.cardId, this.dataset.original)');
new Function('event', 'resolveImageReference', handler).call({ dataset: {} }, {}, () => {});
ok('running the handler does not run the name', globalThis.PWNED === undefined);
ok('the name is carried as data', hostileHtml.includes(`data-original="x'+(globalThis.PWNED=1,'')+'.png"`));

console.log(`\n${failed === 0 ? '✅ ALL GREEN' : '❌ FAILURES'} — ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
