"""
Phase 4 verification for backend/store.py — runs entirely in a fresh temp dir,
so the real _session_backups/ is NEVER touched.

    python3 backend/test_store.py
"""
import json
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from store import SessionStore, content_hash  # noqa: E402

passed = 0
failed = 0

CHECK = "✓"
CROSS = "✗"


def ok(name, cond, extra=""):
    global passed, failed
    if cond:
        passed += 1
        mark = CHECK
    else:
        failed += 1
        mark = CROSS
    suffix = ("  " + extra) if extra else ""
    print(f"  {mark} {name}{suffix}")


def payload(n, saved_at="2026-06-25T00:00:00Z"):
    """A session-shaped payload; `n` drives real content, saved_at is volatile."""
    return {
        "savedAt": saved_at,
        "allCards": [{"id": f"anchor-{i}", "content": f"[C{i}]", "title": f"C{i}", "tags": [], "attachments": []} for i in range(n)],
        "fileTree": {}, "collapsedFolders": {}, "cardOrder": [], "tagColorOffset": 0, "manualTagColors": {},
    }


def dt(i):
    return datetime(2026, 1, 1, 0, i // 60, i % 60, tzinfo=timezone.utc)


with tempfile.TemporaryDirectory() as tmp:
    print(f"\n[temp] {tmp}")

    # 1. first write
    print("\n[1] first write")
    s = SessionStore(tmp, keep_backups=5)
    r = s.write_session(payload(3), dt=dt(0))
    ok("written", r["written"] is True)
    ok("no backup on first write (no prior file)", r["backedUp"] is None and r["backupCount"] == 0)
    ok("session file readable round-trip", len(s.read_session()["allCards"]) == 3)

    # 2. dirty-check: same content, new savedAt -> skip
    print("\n[2] dirty-check (the storm killer)")
    r2 = s.write_session(payload(3, saved_at="2026-06-25T11:11:11Z"), dt=dt(1))
    ok("identical content (only savedAt differs) is NOT written", r2["written"] is False and r2["reason"] == "unchanged")
    ok("no backup created for a no-op save", r2["backupCount"] == 0)
    ok("content_hash ignores savedAt", content_hash(payload(3, "A")) == content_hash(payload(3, "B")))

    # 3. real change -> write + one backup
    print("\n[3] real change -> backup")
    r3 = s.write_session(payload(4), dt=dt(2))
    ok("changed content is written", r3["written"] is True)
    ok("prior state backed up", r3["backedUp"] is not None and r3["backupCount"] == 1)
    ok("backup holds the PRIOR content (3 cards)", len(json.loads((s.backups_dir / r3["backedUp"]).read_text())["allCards"]) == 3)

    # 4. cap / rotate
    print("\n[4] cap/rotate to keep_backups=5")
    for i in range(10):
        s.write_session(payload(10 + i), dt=dt(10 + i))
    backups = s.list_backups()
    ok("backups capped at 5", len(backups) == 5, f"-> {len(backups)} kept")
    ok("kept backups are the MOST RECENT", backups == sorted(backups, key=lambda f: f.name)[-5:])

    # 5. atomic: no temp turds
    print("\n[5] atomic write hygiene")
    leftovers = list(Path(tmp).glob(".tmp_session_*"))
    ok("no leftover .tmp_session_ files", len(leftovers) == 0)

    # 6. corrupt file surfaces (not silently lost)
    print("\n[6] corrupt session surfaces")
    s.session_path.write_text("{ not json", encoding="utf-8")
    raised = False
    try:
        s.read_session()
    except json.JSONDecodeError:
        raised = True
    ok("read_session raises on corrupt JSON", raised)
    rr = s.write_session(payload(2), dt=dt(99), force=True)
    ok("write recovers over a corrupt file", rr["written"] is True and len(s.read_session()["allCards"]) == 2)

    # 7. keep_backups = -1 -> unlimited (never prune existing)
    print("\n[7] keep_backups=-1 -> unlimited (protects existing data)")
    with tempfile.TemporaryDirectory() as tmp2:
        u = SessionStore(tmp2, keep_backups=-1)
        for i in range(12):
            u.write_session(payload(100 + i), dt=dt(i))
        ok("unlimited keeps every backup", len(u.list_backups()) == 11, f"-> {len(u.list_backups())} (11 changes after first write)")

    # 8. force=True overrides dirty-check
    print("\n[8] force override")
    with tempfile.TemporaryDirectory() as tmp3:
        f = SessionStore(tmp3, keep_backups=3)
        f.write_session(payload(1), dt=dt(0))
        forced = f.write_session(payload(1, "later"), dt=dt(1), force=True)
        ok("force=True writes even when unchanged", forced["written"] is True)

    # 9. clear keeps the last state as a backup
    print("\n[9] clear_session backs up the last state")
    with tempfile.TemporaryDirectory() as tmp4:
        c = SessionStore(tmp4, keep_backups=3)
        c.write_session(payload(7), dt=dt(0))
        c.clear_session()
        left = c.list_backups()
        ok("session file removed", not c.session_path.exists())
        ok("the cleared state is the newest backup", len(left) == 1 and len(json.loads(left[-1].read_text())["allCards"]) == 7)
        ok("clearing an absent session changes nothing", c.clear_session() == {"cleared": True} and len(c.list_backups()) == 1)

status = "✅ ALL GREEN" if failed == 0 else "❌ FAILURES"
print(f"\n{status} — {passed} passed, {failed} failed\n")
sys.exit(0 if failed == 0 else 1)
