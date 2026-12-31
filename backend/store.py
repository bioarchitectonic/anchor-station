"""
backend/store.py — PRISM Anchor Station session store (Phase 4 data-hygiene core)

The piece the legacy host got wrong: it wrote a fresh timestamped backup on
EVERY writeSession (no debounce upstream, no cap here) → 175 files / 35 MB.

This store fixes it at the source:
  1. Atomic write      — temp file + os.replace, so a crash never leaves a
                         half-written / corrupt session on disk.
  2. Dirty-check       — the volatile `savedAt` field is ignored when comparing,
                         so the autosave-with-new-timestamp-but-same-cards storm
                         writes NOTHING (no file churn, no backup).
  3. Capped backups    — a backup is taken only when content actually changes,
                         then pruned to the most-recent N. keep_backups=-1 means
                         "unlimited / never prune" (use this to leave existing
                         backups untouched until you opt in).

Pure filesystem logic, no pywebview / GUI deps → unit-testable in a temp dir.
The pywebview js_api (anchor_api.py) will delegate writeSession/readSession here.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_SESSION_FILENAME = "_prism_anchor_session.json"
BACKUPS_DIRNAME = "_session_backups"
DEFAULT_KEEP_BACKUPS = 20

# Fields that change on every save but don't represent real content change.
VOLATILE_KEYS = ("savedAt",)


def backup_stamp(dt: datetime | None = None) -> str:
    """Timestamp matching the existing backup naming, e.g. 2026-06-25T13-45-09-123Z."""
    dt = dt or datetime.now(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H-%M-%S-") + f"{dt.microsecond // 1000:03d}Z"


def _content_only(data):
    """Strip volatile keys so dirty-check compares real content, not timestamps."""
    if isinstance(data, dict):
        return {k: v for k, v in data.items() if k not in VOLATILE_KEYS}
    return data


def _canonical(data) -> str:
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def content_hash(data) -> str:
    """Stable hash of a payload's real content (ignoring savedAt etc.)."""
    return hashlib.sha256(_canonical(_content_only(data)).encode("utf-8")).hexdigest()


def atomic_write_text(path: Path, text: str) -> None:
    """Crash-safe text write: temp file in the same dir + fsync + os.replace.
    Atomic on POSIX (and Windows for same volume), so a crash never leaves a
    half-written / corrupt file on disk. Shared by store.py and anchor_api.py."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".tmp_", suffix=path.suffix or ".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


class SessionStore:
    def __init__(self, folder, filename: str = DEFAULT_SESSION_FILENAME,
                 keep_backups: int = DEFAULT_KEEP_BACKUPS):
        self.folder = Path(folder)
        self.filename = filename
        self.keep_backups = int(keep_backups)

    @property
    def session_path(self) -> Path:
        return self.folder / self.filename

    @property
    def backups_dir(self) -> Path:
        return self.folder / BACKUPS_DIRNAME

    @property
    def _backup_stem(self) -> str:
        return self.filename[:-5] if self.filename.endswith(".json") else self.filename

    # ── reads ────────────────────────────────────────────────────────────────
    def read_session(self):
        """Return the parsed session dict, or None if absent.
        Raises json.JSONDecodeError on a corrupt file (surfaced, never silently lost)."""
        p = self.session_path
        if not p.exists():
            return None
        return json.loads(p.read_text(encoding="utf-8"))

    def list_backups(self):
        """Backups for this session, oldest→newest (timestamp sorts lexically)."""
        if not self.backups_dir.exists():
            return []
        prefix = self._backup_stem + "_"
        files = [f for f in self.backups_dir.iterdir()
                 if f.is_file() and f.name.startswith(prefix) and f.name.endswith(".json")]
        return sorted(files, key=lambda f: f.name)

    # ── writes ───────────────────────────────────────────────────────────────
    def _backup_existing(self, dt: datetime | None = None):
        p = self.session_path
        if not p.exists():
            return None
        self.backups_dir.mkdir(parents=True, exist_ok=True)
        dest = self.backups_dir / f"{self._backup_stem}_{backup_stamp(dt)}.json"
        shutil.copy2(p, dest)
        return dest

    def rotate_backups(self):
        """Prune to the most-recent keep_backups. keep_backups < 0 → unlimited."""
        if self.keep_backups < 0:
            return []
        backups = self.list_backups()
        excess = backups if self.keep_backups == 0 else backups[:-self.keep_backups]
        for f in excess:
            f.unlink()
        return [f.name for f in excess]

    def write_session(self, data, *, force: bool = False, dt: datetime | None = None):
        """Write the session atomically, backing up the prior content (capped).
        Skips entirely when the new content matches what's on disk (dirty-check),
        unless force=True. Returns a small result dict."""
        existing = None
        if self.session_path.exists():
            try:
                existing = json.loads(self.session_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                existing = None  # corrupt on disk → treat as needing a rewrite

        if existing is not None and not force and content_hash(existing) == content_hash(data):
            return {"written": False, "reason": "unchanged", "backupCount": len(self.list_backups())}

        backed = self._backup_existing(dt)        # snapshot prior state (only if a file existed)
        atomic_write_text(self.session_path, json.dumps(data, ensure_ascii=False, indent=2))
        pruned = self.rotate_backups()
        return {
            "written": True,
            "backedUp": backed.name if backed else None,
            "pruned": pruned,
            "backupCount": len(self.list_backups()),
        }

    def clear_session(self):
        """Remove the session file. Its last state goes to the backups first, so a clear can be undone."""
        self._backup_existing()
        self.rotate_backups()
        if self.session_path.exists():
            self.session_path.unlink()
        return {"cleared": True}
