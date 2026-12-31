// ═══════════════════════════════════════════════
// core/parser.js — Markdown → anchor cards, anchor-title + image-ref parsing
//
// Phase 1 extraction from anchor-station-v1.0.0.html. FAITHFUL: 1:1 behavior.
// Pure (no DOM, no globals). Source line refs noted per function.
// ═══════════════════════════════════════════════

import { withCardId, disambiguateCardTitles } from './model.js';

// src:1856 — tags are inline #hashtags in the card body.
export function tagsFromContent(content) {
  return [...new Set((content.match(/#[\w]+/g) || []).map(t => t.slice(1)))];
}

// Display-only cleanup for hashtags already promoted into card.tags. The raw
// content remains the source of truth for editing, persistence, and export.
// Markdown headings use whitespace after `#`, so they do not match the tag
// syntax and remain visible.
export function hideDisplayTags(content) {
  const lines = String(content || '').split('\n');
  const visibleLines = [];

  lines.forEach((line) => {
    const hadTag = /#[\w]+/.test(line);
    let visible = line.replace(/[ \t]*#[\w]+/g, '');

    // A tag at the start of an otherwise textual line can leave behind the
    // separator that followed it. Remove only that separator, not indentation
    // on ordinary lines.
    if (/^[ \t]*#[\w]+/.test(line)) visible = visible.replace(/^[ \t]+/, '');

    // Do not leave an empty metadata row where a tag-only line used to be.
    if (hadTag && !visible.trim()) return;
    visibleLines.push(visible);
  });

  return visibleLines.join('\n').replace(/^\n+|\n+$/g, '');
}

// src:2026
export function cleanAnchorTitle(rawTitle) {
  return rawTitle
    .split('|')
    .pop()
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/:$/, '');
}

// src:1966 — first [single] or [[double]] bracket anchor that is not an image embed.
export function firstVisibleAnchor(content) {
  const anchors = [];
  const doubleBracket = /\[\[([^\]\n]+)\]\]/g;
  let match;
  while ((match = doubleBracket.exec(content))) {
    if (content[match.index - 1] !== '!') {
      anchors.push({ start: match.index, end: match.index + match[0].length, text: match[1] });
    }
  }

  const singleBracket = /\[([^\]\n]+)\]/g;
  while ((match = singleBracket.exec(content))) {
    const prev = content[match.index - 1];
    const next = content[match.index + match[0].length];
    if (prev !== '!' && prev !== '[' && next !== ']') {
      anchors.push({ start: match.index, end: match.index + match[0].length, text: match[1] });
    }
  }

  return anchors.sort((a, b) => a.start - b.start)[0] || null;
}

// src:1961
export function anchorTitleFromBlock(content) {
  const anchor = firstVisibleAnchor(content);
  return anchor ? cleanAnchorTitle(anchor.text) : '';
}

// src:1988 — strip the display-title anchor token (and its line if now empty).
export function hideDisplayTitleAnchor(content) {
  const anchor = firstVisibleAnchor(content);
  if (!anchor) return content;
  let start = anchor.start;
  let end = anchor.end;
  const lineStart = content.lastIndexOf('\n', anchor.start - 1) + 1;
  const nextLineBreak = content.indexOf('\n', anchor.end);
  const lineEnd = nextLineBreak === -1 ? content.length : nextLineBreak;
  const lineWithoutAnchor = content.slice(lineStart, anchor.start) + content.slice(anchor.end, lineEnd);
  if (!lineWithoutAnchor.trim()) {
    start = lineStart;
    end = nextLineBreak === -1 ? lineEnd : lineEnd + 1;
  }

  const before = content.slice(0, start).replace(/[ \t]+$/, '');
  const after = content.slice(end).replace(/^[ \t]+/, '');
  const spacer = before && after && !/\s$/.test(before) && !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
  return (before + spacer + after).replace(/^\n+|\n+$/g, '');
}

// src:2008 — rewrite the display-title anchor token to a new title (preserves alias + bracket style).
export function syncDisplayTitleAnchor(content, title) {
  const nextTitle = String(title || '').trim();
  if (!nextTitle) return content;
  const anchor = firstVisibleAnchor(content);
  if (!anchor) return `[${nextTitle}]\n${content}`.replace(/^\n+|\n+$/g, '');

  const token = content.slice(anchor.start, anchor.end);
  const isDoubleBracket = token.startsWith('[[');
  const previousText = anchor.text || '';
  const aliasIndex = previousText.indexOf('|');
  const nextText = aliasIndex >= 0
    ? `${previousText.slice(0, aliasIndex + 1)}${nextTitle}`
    : nextTitle;
  const nextToken = isDoubleBracket ? `[[${nextText}]]` : `[${nextText}]`;

  return content.slice(0, anchor.start) + nextToken + content.slice(anchor.end);
}

// src:2035
export const IMAGE_FILE_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

// src:2037 — Obsidian ![[...]] embeds + markdown ![](...) images, in document order.
export function imageRefsFromContent(content) {
  const refs = [];
  let match;
  const obsidianEmbed = /!\[\[([^\]\n]+)\]\]/g;
  while ((match = obsidianEmbed.exec(content))) {
    refs.push({
      type: 'image',
      token: match[0],
      original: match[1].split('|')[0].trim(),
      index: match.index,
      missing: true,
    });
  }

  const markdownImage = /!\[[^\]\n]*\]\(([^)\n]+)\)/g;
  while ((match = markdownImage.exec(content))) {
    const rawPath = match[1].trim().replace(/^<|>$/g, '').replace(/\s+["'][^"']*["']$/, '');
    refs.push({
      type: 'image',
      token: match[0],
      original: rawPath,
      index: match.index,
      missing: true,
    });
  }

  return refs.sort((a, b) => a.index - b.index);
}

// src:1823 — split a markdown file into anchor cards (one per fenced ``` block, len >= 2).
export function parseMD(text, fileName, folderKey, folderDisplay) {
  const out = [];
  const body = text.replace(/^---[\s\S]*?---\s*\n/, '');
  const lines = body.split('\n');

  let lastTitle = fileName;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    const bm = line.match(/^\*\*(.+?)\*\*/);
    if (bm) { lastTitle = bm[1].trim().replace(/:$/, ''); i++; continue; }

    if (line.trim().startsWith('```')) {
      const blockLines = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '```') { blockLines.push(lines[i]); i++; }
      i++;
      const content = blockLines.join('\n').replace(/^\n+|\n+$/g, '');
      if (content.length >= 2) {
        const title = anchorTitleFromBlock(content) || lastTitle;
        out.push(withCardId({ title, content, attachments: imageRefsFromContent(content), tags: tagsFromContent(content), source: fileName, folder: folderKey, folderDisplay }));
      }
      continue;
    }
    i++;
  }

  disambiguateCardTitles(out);
  return out;
}
