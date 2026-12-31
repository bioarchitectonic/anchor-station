# Anchor Station

> A folder-based Markdown anchor extractor with research-grade provenance.
> One module in the PRISM toolchain (more to come).

![version](https://img.shields.io/badge/version-v1.0.0-6fe0a6)
![platform](https://img.shields.io/badge/platform-pywebview-57c8dd)
![license](https://img.shields.io/badge/license-MIT-f2b84b)

[![Anchor Station demo: three anchors typed in a Markdown editor, the file dropped into Anchor Station, then the cards filtered by tag, searched and flagged](docs/demo.gif)](docs/demo.mp4)

*The demo uses mock notes. The full video (1080p, no sound) is a download: [`docs/demo.mp4`](docs/demo.mp4).*

---

## Overview

Anchor Station reads a folder of Markdown (`.md`) files and decomposes it into
discrete **anchors** — `**bold header**` + fenced-code-block pairs — that can be
navigated, filtered, searched, edited, reordered, and exported as structured
input to downstream tools.

It works with an **Obsidian-compatible Markdown folder (vault)**, so you can keep
it in sync with Obsidian if you use one — but **Obsidian is not required**: any
plain folder of `.md` files works just as well.

It is built for research workflows where the *provenance* of a note matters as
much as its content: every import-to-finalize cycle is captured as a standalone
`.json` audit record (source files, word counts, time on task, anchor deltas,
export destination). Anchor Station's export is **designed to feed** the
**Anchor Readr** hardware, which renders anchors as spatial nodes.

```
Markdown files (.md) ──▶  Anchor Station  ──▶  anchor .md bundle  ──▶  Anchor Readr
                          (parse · curate)      + provenance .json     (Hardware)
```

---

## The anchor convention

An anchor is the smallest addressable unit Anchor Station extracts. The
convention is deliberate and minimal:

    **Optional bold header**
    ```
    [Display Title]
    ...body...
    #TAG
    ```

The fenced code block is the anchor; an optional `**bold header**` just above it
names it (otherwise the `[Display Title]` token, or the filename, is used).
`#TAGS` inside the block are extracted; YAML frontmatter is stripped.

Inside an anchor, wrap an important term in triple stars to render it in bold:

    The ***sodium-potassium pump*** maintains the resting membrane potential.

The stars remain visible while editing and remain unchanged in saved sessions
and exports; only the card and full-screen reading views apply the bold style.

> **One thing, three names.** An *anchor* (this app's term) is the same object
> as a *card* (how the UI renders it) and a *node* (in the provenance `.json` and
> the downstream graph — Anchor Readr renders each anchor as a node). The name
> just follows the context.

### Images from an Obsidian vault

Put the image embed **inside the anchor's fenced code block**, using either
Obsidian or standard Markdown syntax:

    **Cell Structure**
    ```
    [Cell Structure]
    ![[Attachments/cell membrane.png]]
    ![Detail](Attachments/channel.jpg)
    #BIOLOGY
    ```

Then import the **vault root folder** with **Import Folder**. The selected folder
is the image-resolution boundary, so choosing the vault root is important when
notes refer to a shared attachments folder elsewhere in the vault. Anchor Station
scans that selected folder recursively, resolves image paths,
copies each matched file into its managed session assets, and records the copied
path in the session JSON. Exact relative paths are preferred; a filename-only
embed such as `![[cell membrane.png]]` is resolved only when that filename is
unique in the selected folder.

With the default session, managed copies live at:

    data/current/assets/<anchor-id>/<image-file>

For a loaded session JSON elsewhere, the `assets/` folder is created beside that
session; the default `data/current` session is presently the fully verified
desktop path because it is served by Anchor Station's local HTTP origin. Do not
manually edit the asset folder or session attachment metadata.
If a reference cannot be matched, the card shows an unresolved-image button;
click it to choose the file manually. PNG, JPG/JPEG, GIF, WebP, SVG, BMP, and
AVIF are supported. HEIC/HEIF should be converted to PNG or JPEG before import.

---

## Open it (no terminal)

- **Mac** — double-click **`start_mac.command`**.
  (First time only: right-click → Open, then Open, to clear macOS's warning.)

The first launch sets up a small local environment and installs `pywebview`
(~1 minute); after that it is instant. Anchor Station opens in **its own desktop
window** — close the window to quit. You need Python 3.11–3.13 installed once
(python.org); see `WRAP_README.md` for the why and for the by-hand steps.

The window starts **empty** — click **Import Folder** (or drag a folder in) to
populate it.

---

## Feature map

**INGESTION**
- Full folder import, multi-file `.md` import, or drag-drop
- Hidden folders (`.trash`, `.obsidian`, `.git`) are skipped on folder import
- Folder hierarchy preserved; auto-deduplicates re-imports
- YAML frontmatter stripped
- `[[wiki-link]]` and `#tag` extraction (Obsidian-style)

**NAVIGATION**
- Three-pane: folder tree / anchor grid / detail panel
- File-, folder-, and tag-level filtering
- Live search; 1- or 2-column display
- Manual or auto-assigned tag colors
- Drag-resizable panels (double-click a divider to reset)

**EDITING**
- Inline edit (⌘S / Esc)
- Full-screen raw anchor preview with right-click edit
- Flag for triage; flagged-only view
- Drag-reorder with persistent order

**IMAGES**
- Both `![[embed]]` and `![](standard)` syntax supported
- Automatic Obsidian-vault image discovery and managed copying
- Deferred resolution: link unresolved images post-import
- Local asset storage; restored on session reload

**SESSION**
- Single-file local `.json` — load / disengage / replace
- Auto-save 0.8 seconds after the last change; ⌘S and SAVE use the same timer.
  **Wait a second after your last edit before you close the window**, or that
  edit is not written
- A file picked from `_session_backups/` opens as a `restored_<time>.json` copy,
  so backup rotation cannot remove the session you are working in
- Auto-restore of last session on launch
- Atomic writes + capped/rotated backups (no backup-storm)

**PROVENANCE** (research-grade audit trail)
- Per-file word count + anchors created
- Elapsed time from import to finalize
- Initial vs. final anchor count, deltas, export destination
- Full anchor ID + title manifest
- Standalone JSON — cite-able and reproducible

**EXPORT**
- Structured anchor payload (per-anchor `.md` with YAML frontmatter), designed
  as an input feed for the Anchor Readr hardware

---

## Architecture (at a glance)

Anchor Station is a clean **core / platform / ui / backend** split. The full
system-architecture diagram (EN + KR) is kept with the project.

- **`src/core/`** — pure logic (parser, model, session, filter, provenance); no DOM.
- **`src/platform/`** — a typed 14-method contract (the front-end↔backend seam)
  with adapters for **pywebview** (Python), **browser** (localStorage), and a
  legacy host (Electron).
- **`src/ui/`** — state, render, controller.
- **`backend/`** — Python: `app.py` (serves the UI to a WebKit window over
  localhost) → `anchor_api.py` (the 14-method bridge) → `store.py` (atomic write,
  `savedAt` dirty-check, capped/rotated backups).

The original single-file build, `anchor-station-v1.0.0.html`, is preserved
and still runs standalone.

---

## Tests

    node test/platform.test.mjs
    node test/display-tags.test.mjs
    node test/folder-import.test.mjs
    node test/core.test.mjs
    node test/core-extra.test.mjs
    python3 backend/test_store.py
    python3 backend/test_anchor_api.py
    python3 backend/test_app_serve.py

These eight suites run on a fresh clone. The JavaScript ones use the synthetic
notes in `test/helpers/sample.mjs`. One more needs a step first:
`test/ui.integration.test.mjs` needs `npm i -D jsdom`.

---

## License & credits

Anchor Station is released under the **MIT License** — you're free to use,
modify, and redistribute it; just keep the copyright notice. See `LICENSE` for
the full text and `THIRD_PARTY.md` for the components it builds on (each keeps
its own license).

Copyright (c) 2026 Jeong-Pyo Han (THE BIO-ARCHITECTONIC).
Anchor Station is part of **THE BIO-ARCHITECTONIC**.
