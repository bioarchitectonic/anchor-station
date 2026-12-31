"""
backend/anchor_api.py — PRISM Anchor Station pywebview js_api (Phase 4)

The full 14-method backend contract (see src/platform/contract.js), implemented
in Python and exposed to the renderer via pywebview as `window.pywebview.api.*`.
The JS adapter (src/platform/pywebview.js) is a 1:1 passthrough, so the method
names and arg/return shapes here are transcribed straight from the v1.0.0
`window.prismAnchor` call sites.

Design notes
------------
* Session read/write/clear DELEGATE to store.SessionStore, so the data-hygiene
  work (atomic write + savedAt dirty-check + capped/rotated backups) is reused
  exactly — no second copy of that logic.
* NO top-level pywebview import. The three native-dialog touchpoints
  (open-file, pick-folder, confirm) are isolated behind `_pick_open_file`,
  `_pick_folder`, `_confirm`; the real ones lazy-import webview and use
  self._window. Everything else is pure filesystem logic, so the whole api is
  unit-testable headless (tests just override those three).
* pywebview always calls a bridged method with exactly one JS arg (the adapter
  sends `{}` when JS passed nothing), so every method accepts a single optional
  dict `a`.

app.py wires it up:
    api = AnchorApi(root=<data folder>, session_filename='_prism_anchor_session.json')
    window = webview.create_window('PRISM Anchor Station', 'index.html', js_api=api)
    api._window = window          # needed for the dialog methods
    webview.start()
"""

from __future__ import annotations

import base64
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from store import (
    SessionStore,
    BACKUPS_DIRNAME,
    DEFAULT_SESSION_FILENAME,
    DEFAULT_KEEP_BACKUPS,
    backup_stamp,
    atomic_write_text,
)

PREFS_FILENAME = "_prism_anchor_prefs.json"
ASSETS_DIRNAME = "assets"
PROVENANCE_SUBPATH = (".prism", "provenance", "sessions")
IMAGE_SUFFIXES = frozenset({".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"})


def _iso_ms(dt: datetime | None = None) -> str:
    """ISO-8601 with millisecond precision + Z, e.g. 2026-05-23T01:51:32.054Z."""
    dt = dt or datetime.now(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def _provenance_stamp(dt: datetime | None = None) -> str:
    """Fallback session id matching the existing anchor_YYYY-MM-DD_HHMMSS naming."""
    dt = dt or datetime.now(timezone.utc)
    return "anchor_" + dt.strftime("%Y-%m-%d_%H%M%S")


def _safe_filename(name: str) -> str:
    """Make a card title safe as a single path component (mac: '/' and ':' are illegal)."""
    cleaned = (name or "").replace("/", "-").replace(":", "-").strip()
    return cleaned or "anchor"


class AnchorApi:
    def __init__(self, root, session_filename: str = DEFAULT_SESSION_FILENAME,
                 keep_backups: int = DEFAULT_KEEP_BACKUPS, window=None,
                 server_base=None, served_root=None):
        # pywebview offers the page every public attribute of this object, and the methods of
        # any object such an attribute holds. The underscore keeps Path and Window out of reach.
        self._root = Path(root)
        self.session_filename = session_filename
        self.keep_backups = int(keep_backups)
        self._window = window  # pywebview Window; set by app.py after create_window
        # When the front-end is served over http (app.py's localhost server), assets
        # must come back as http URLs — a WebKit http origin refuses to load file://.
        # server_base e.g. "http://127.0.0.1:54321"; served_root = the dir that server
        # serves (so we can express the asset as a path relative to it).
        self.server_base = server_base.rstrip("/") if server_base else None
        self._served_root = Path(served_root) if served_root else None

    # ── path helpers ───────────────────────────────────────────────────────────
    def _resolve(self, folder_path, file_path):
        """Resolve (folder, filename) from the renderer's {folderPath, filePath}."""
        if file_path:
            p = Path(file_path)
            folder = Path(folder_path) if folder_path else p.parent
            filename = p.name
        else:
            folder = Path(folder_path) if folder_path else self._root
            filename = self.session_filename
        return folder, filename

    def _store(self, folder_path, file_path) -> SessionStore:
        folder, filename = self._resolve(folder_path, file_path)
        return SessionStore(folder, filename, keep_backups=self.keep_backups)

    def _asset_url(self, dest: Path) -> str:
        """http URL when served over app.py's localhost server, else file://.
        (A WebKit http origin won't load file:// — see app.py.)"""
        if self.server_base and self._served_root:
            try:
                rel = dest.resolve().relative_to(self._served_root.resolve())
            except ValueError:
                return dest.as_uri()  # asset lives outside the served root → best effort
            return f"{self.server_base}/{quote(rel.as_posix())}"
        return dest.as_uri()

    @staticmethod
    def _asset_destination(folder: Path, asset_path: str) -> Path:
        """Resolve an asset path without allowing it to escape the session asset root."""
        asset_root = (folder / ASSETS_DIRNAME).resolve()
        dest = (asset_root / asset_path).resolve()
        try:
            dest.relative_to(asset_root)
        except ValueError as exc:
            raise ValueError(f"asset path escapes asset root: {asset_path}") from exc
        return dest

    # ── native dialogs (overridden in tests) ────────────────────────────────────
    def _pick_open_file(self):
        import webview
        res = self._window.create_file_dialog(
            webview.OPEN_DIALOG, file_types=("JSON files (*.json)", "All files (*.*)"))
        return res[0] if res else None

    def _pick_folder(self):
        import webview
        res = self._window.create_file_dialog(webview.FOLDER_DIALOG)
        return res[0] if res else None

    def _confirm(self, message: str) -> bool:
        return bool(self._window.evaluate_js(f"window.confirm({json.dumps(message)})"))

    # ═══════════════════════ 14-method contract ═══════════════════════
    # 1. defaultFolder() -> {folderPath, filePath}
    def defaultFolder(self, a=None):
        return {
            "folderPath": str(self._root),
            "filePath": str(self._root / self.session_filename),
        }

    # 2. readSession({folderPath, filePath}) -> {folderPath, filePath, data}
    def readSession(self, a=None):
        a = a or {}
        store = self._store(a.get("folderPath"), a.get("filePath"))
        return {
            "folderPath": str(store.folder),
            "filePath": str(store.session_path),
            # None if absent. A corrupt file raises, so the renderer reports it instead of
            # showing an empty window that the next save would write over the file.
            "data": store.read_session(),
        }

    # 3. writeSession({folderPath, filePath, data}) -> {folderPath, filePath, ...diag}
    def writeSession(self, a=None):
        a = a or {}
        store = self._store(a.get("folderPath"), a.get("filePath"))
        result = store.write_session(a.get("data"))  # dirty-check + cap/rotate
        # renderer only reads folderPath/filePath; the rest is harmless diagnostics
        return {
            "folderPath": str(store.folder),
            "filePath": str(store.session_path),
            "written": result.get("written"),
            "backedUp": result.get("backedUp"),
            "pruned": result.get("pruned"),
            "backupCount": result.get("backupCount"),
        }

    # 4. clearSession({folderPath, filePath}) -> {}
    def clearSession(self, a=None):
        a = a or {}
        self._store(a.get("folderPath"), a.get("filePath")).clear_session()
        return {}

    # 5. chooseSession() -> {folderPath, filePath, fileName, data} | None
    def chooseSession(self, a=None):
        path = self._pick_open_file()
        if not path:
            return None
        p = Path(path)
        data = json.loads(p.read_text(encoding="utf-8"))  # invalid JSON -> renderer shows error
        if p.parent.name == BACKUPS_DIRNAME:
            # Still one of some session's backups: that session's rotation would delete it
            # while it is in use. Work in a copy beside that session, where its images are.
            home = p.parent
            while home.name == BACKUPS_DIRNAME:
                home = home.parent
            copy = home / f"restored_{backup_stamp()}.json"
            shutil.copy2(p, copy)
            p = copy
        return {
            "folderPath": str(p.parent),
            "filePath": str(p),
            "fileName": p.name,
            "data": data,
        }

    # 6. chooseMarkdownFolder() -> {folderPath, canceled, files[], images[]}
    #
    # WKWebView's HTML file-input delegate currently ignores `webkitdirectory`
    # and opens a file-only panel. Use pywebview's native folder dialog instead,
    # then serialize Markdown sources for the controller's shared ingest path.
    def chooseMarkdownFolder(self, a=None):
        path = self._pick_folder()
        if not path:
            return {"folderPath": None, "canceled": True, "files": [], "images": []}

        folder = Path(path)
        if not folder.is_dir():
            raise NotADirectoryError(f"not a folder: {folder}")

        folder_name = folder.name or folder.anchor or "ROOT"
        found = []
        for base, dirs, names in os.walk(folder):
            # Hidden folders hold other things than notes: .trash is what Obsidian deleted,
            # .obsidian and .git are settings and history.
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            found += [Path(base) / n for n in names if not n.startswith(".")]
        found.sort(key=lambda p: p.relative_to(folder).as_posix().casefold())

        files, images = [], []
        for source in found:
            suffix = source.suffix.lower()
            if not source.is_file() or (suffix != ".md" and suffix not in IMAGE_SUFFIXES):
                continue
            stat = source.stat()
            record = {
                "name": source.name,
                "webkitRelativePath": f"{folder_name}/{source.relative_to(folder).as_posix()}",
                "size": stat.st_size,
                "lastModified": int(stat.st_mtime * 1000),
            }
            if suffix == ".md":
                files.append({**record, "text": source.read_text(encoding="utf-8", errors="replace")})
            else:
                images.append({**record, "sourcePath": str(source)})

        return {"folderPath": str(folder), "canceled": False, "files": files, "images": images}

    # 7. readPrefs() -> {data}
    def readPrefs(self, a=None):
        p = self._root / PREFS_FILENAME
        if not p.exists():
            return {"data": {}}
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return {"data": {}}
        # Hygiene: if the remembered session file no longer exists (e.g. an old
        # off-repo path), drop the last-session keys so the renderer falls
        # back to defaultFolder instead of trying to load a vanished file.
        last = data.get("lastSessionFilePath")
        if last and not Path(last).exists():
            data = {k: v for k, v in data.items()
                    if k not in ("lastSessionFilePath", "lastSessionFolderPath")}
            data["missingSessionFilePath"] = last  # the renderer says so; the default session is not the one asked for
        return {"data": data}

    # 8. writePrefs({data}) -> {}
    def writePrefs(self, a=None):
        a = a or {}
        atomic_write_text(self._root / PREFS_FILENAME,
                           json.dumps(a.get("data", {}), ensure_ascii=False, indent=2))
        return {}

    # 9. writeAsset({folderPath, assetPath, fileName, dataUrl}) -> {folderPath, assetPath, url}
    def writeAsset(self, a=None):
        a = a or {}
        folder = Path(a.get("folderPath") or self._root)
        asset_path = a["assetPath"]                      # "<cardId>/<fileName>"
        dest = self._asset_destination(folder, asset_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        data_url = a.get("dataUrl", "")
        b64 = data_url.split(",", 1)[1] if "," in data_url else data_url
        dest.write_bytes(base64.b64decode(b64))
        return {"folderPath": str(folder), "assetPath": asset_path, "url": self._asset_url(dest)}

    # 10. copyAsset({sourceRoot, sourcePath, folderPath, assetPath, fileName})
    #     -> {folderPath, assetPath, url}
    def copyAsset(self, a=None):
        """Copy a referenced image from a user-selected Obsidian vault."""
        a = a or {}
        source_root = Path(a["sourceRoot"]).resolve()
        source = Path(a["sourcePath"]).resolve()
        try:
            source.relative_to(source_root)
        except ValueError as exc:
            raise ValueError(f"source image is outside selected vault: {source}") from exc
        if not source.is_file() or source.suffix.lower() not in IMAGE_SUFFIXES:
            raise ValueError(f"unsupported or missing source image: {source}")

        folder = Path(a.get("folderPath") or self._root)
        asset_path = a["assetPath"]
        dest = self._asset_destination(folder, asset_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        if source != dest:
            shutil.copy2(source, dest)
        return {"folderPath": str(folder), "assetPath": asset_path, "url": self._asset_url(dest)}

    # 11. assetUrl({folderPath, assetPath}) -> {url}
    def assetUrl(self, a=None):
        a = a or {}
        folder = Path(a.get("folderPath") or self._root)
        dest = self._asset_destination(folder, a["assetPath"])
        if not dest.exists():
            raise FileNotFoundError(f"asset not found: {dest}")  # renderer -> missing=true
        return {"url": self._asset_url(dest)}

    # 12. exportCards({cards}) -> {folderPath, exportedCount, canceled?}
    def exportCards(self, a=None):
        a = a or {}
        cards = a.get("cards") or []
        parent = self._pick_folder()
        if not parent:
            return {"folderPath": None, "exportedCount": 0, "canceled": True}
        export_dir = Path(parent) / f"Prism Anchor Export {backup_stamp()}"
        export_dir.mkdir(parents=True, exist_ok=True)
        used: set[str] = set()  # case-folded: the default Mac file system reads "ATP" and "Atp" as one name
        count = 0
        for card in cards:
            base = _safe_filename(card.get("title") or card.get("id") or "anchor")
            name, n = base, 0
            while name.casefold() in used:
                n += 1
                name = f"{base} ({n})"
            used.add(name.casefold())
            (export_dir / f"{name}.md").write_text(self._card_to_md(card), encoding="utf-8")
            count += 1
        return {"folderPath": str(export_dir), "exportedCount": count}

    @staticmethod
    def _card_to_md(card) -> str:
        title = card.get("title") or ""
        quoted = lambda value: json.dumps(value, ensure_ascii=False)  # a JSON string is a valid YAML scalar, quotes and all
        lines = [
            "---",
            f'prism_anchor_id: {quoted(card.get("id", ""))}',
            f'title: {quoted(title)}',
            f'source: {quoted(card.get("source", ""))}',
            f'folder: {quoted(card.get("folder") or "ROOT")}',
            f'exported_at: "{_iso_ms()}"',
            f'tags: {json.dumps(card.get("tags") or [], ensure_ascii=False)}',
            "---",
            f"# {title}",
            "",
            "```",
            card.get("content") or "",
            "```",
            "",
        ]
        return "\n".join(lines)

    # 13. writeProvenanceSession({folderPath, data}) -> {folderPath}
    def writeProvenanceSession(self, a=None):
        a = a or {}
        folder = Path(a.get("folderPath") or self._root)
        data = a.get("data") or {}
        # The id can come from a session file written elsewhere: one file name, never a path.
        session_id = _safe_filename(Path(str(data.get("session_id") or _provenance_stamp())).name)
        dest = folder.joinpath(*PROVENANCE_SUBPATH) / f"{session_id}.json"
        atomic_write_text(dest, json.dumps(data, ensure_ascii=False, indent=2))
        return {"folderPath": str(folder)}

    # 14. confirmDisengage() -> {confirmed}
    def confirmDisengage(self, a=None):
        return {"confirmed": self._confirm(
            "Do you wish to disengage the current Anchor session?")}
