# Anchor Station — native-window wrap (pywebview)

This opens the modular Anchor Station front-end (`index.html` + `src/`) in its
**own desktop window** via [pywebview], backed by a small Python API — instead of
a browser tab. Goal: a self-contained app, a step toward a `.app` / `.dmg`.

## How it works

`backend/app.py`:
1. Serves `index.html` + `src/` over a **localhost HTTP server**. This is
   deliberate — pywebview loads a local file via `file://`, and browser engines
   block ES-module imports (`import './app.js'`) over `file://`. Serving over
   `http://127.0.0.1` makes the module graph load normally.
2. Opens a WebKit window pointed at that URL, with `AnchorApi` injected as the
   JavaScript bridge. pywebview exposes it at `window.pywebview.api`, so
   `src/platform/contract.js` auto-detects the **pywebview** route and binds the
   14-method backend contract.

`backend/anchor_api.py` implements those 14 methods over `backend/store.py`
(atomic writes, `savedAt` dirty-check, capped/rotated backups), plus the native
file/folder dialogs. The `src/` package is **unchanged** by the wrap — the same
code runs in a browser (localStorage adapter) or behind this window.

## Try it (on your Mac)

> **Requires Python 3.11–3.13.** pywebview's macOS backend (PyObjC) isn't ready
> for **Python 3.14** yet (fails with `module 'objc' has no attribute 'arch'`).
> The launcher auto-prefers a 3.12/3.13/3.11 interpreter if you have one. If you
> *only* have 3.14, install Python 3.12 (python.org, or `brew install
> python@3.12`) and run the launcher again.

Easiest:

1. Double-click **`start_mac.command`**
   (first run sets up a `.venv` + installs `pywebview`, ~1 min).
2. Anchor Station opens in its own window. **Close the window to quit** — no
   terminal, no browser tab.

Or by hand (note: call `./.venv/bin/python -m pip`, **not** `activate`/`pip` —
those break when the folder path has spaces or quotes, like
`.../"THE BIO-ARCHITECTONIC"/...`):

```bash
cd anchor_station
python3 -m venv .venv
./.venv/bin/python -m pip install -r requirements.txt
./.venv/bin/python backend/app.py
```

If a previous attempt left a broken `.venv`, delete it — `rm -rf .venv` — and
re-run; the launcher rebuilds it.

## What to look for
- Its own window + Dock icon, titled **Anchor Station**.
- The window starts empty; **Import Folder** (or drag a folder in) populates it.
- Close window → the process and its localhost server stop cleanly.
- Everything inside (import, filter, search, inline/preview edit, drag-reorder,
  flag, export, provenance, the native folder/save dialogs) works the same as the
  browser build.

## Honest limitations of this build
- It's still "Python + a window", **not yet a frozen `.app`**. Next step is
  PyInstaller/py2app to bundle the interpreter so no `python3`/venv is needed.
- The session + backups live under `data/current/` inside this folder. Fine for
  use now; for a real `/Applications` install that work dir should move to
  `~/Library/Application Support/Anchor Station` (user-writable; an app in
  `/Applications` is not). One small config change when we get there.

## Path to a real `.dmg` (later)
1. (now) Confirm the native window feels right. ← you are here
2. Move the work dir to `~/Library/Application Support/Anchor Station`.
3. `pyinstaller`/`py2app` spec → `Anchor Station.app` (bundles Python + deps).
4. Wrap `Anchor Station.app` in a `.dmg` (drag-to-Applications).
5. Distribution only: Apple Developer ID ($99/yr) to sign + notarize, so users
   don't get the "unidentified developer" warning. **Not needed for testing/demo.**

[pywebview]: https://pywebview.flowrl.com/
