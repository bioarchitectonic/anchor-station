"""
backend/test_anchor_api.py — headless tests for the 14-method pywebview js_api.

Exercises anchor_api.AnchorApi against a temp dir, using the current real
session as the round-trip fixture when available. The three native-dialog
touchpoints are stubbed, so the whole contract is verified without a GUI.
Real data on disk is never touched (temp dir + a read-only copy of the fixture).

Run:  python3 backend/test_anchor_api.py      (from anchor_station/)
"""

from __future__ import annotations

import base64
import json
import tempfile
import time
from pathlib import Path

from anchor_api import AnchorApi, ASSETS_DIRNAME

CONTRACT_METHODS = [
    "defaultFolder", "readSession", "writeSession", "clearSession", "chooseSession",
    "chooseMarkdownFolder", "readPrefs", "writePrefs", "writeAsset", "copyAsset", "assetUrl", "exportCards",
    "writeProvenanceSession", "confirmDisengage",
]

# 1x1 transparent PNG
PNG_B64 = ("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
           "+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
PNG_DATA_URL = "data:image/png;base64," + PNG_B64

REPO_DATA = Path(__file__).resolve().parent.parent / "data" / "current"
REAL_FIXTURE = REPO_DATA / "_prism_anchor_session_experiment.json"


class StubApi(AnchorApi):
    """AnchorApi with the native dialogs replaced by canned values."""
    def __init__(self, *args, **kw):
        super().__init__(*args, **kw)
        self.stub_open_file = None
        self.stub_folder = None
        self.stub_confirm = True

    def _pick_open_file(self):
        return self.stub_open_file

    def _pick_folder(self):
        return self.stub_folder

    def _confirm(self, message):
        return self.stub_confirm


def _load_fixture():
    """Current real payload if present, else a faithful-shaped synthetic one."""
    if REAL_FIXTURE.exists():
        data = json.loads(REAL_FIXTURE.read_text(encoding="utf-8"))
        return data, True
    data = {
        "savedAt": "2026-06-25T00:00:00.000Z",
        "allCards": [
            {"title": "Card A", "content": "[Card A]\nbody\n#TAG1", "tags": ["TAG1"],
             "source": "src1", "folder": "ROOT", "id": "anchor-aaa", "attachments": []},
            {"title": "Card A", "content": "[Card A]\nother\n#TAG2", "tags": ["TAG2"],
             "source": "src2", "folder": "Test", "id": "anchor-bbb", "attachments": []},
        ],
        "fileTree": {}, "collapsedFolders": {}, "cardOrder": ["anchor-aaa", "anchor-bbb"],
        "tagColorOffset": 0, "manualTagColors": {},
    }
    return data, False


# ── tiny test harness (mirrors test_store.py style) ──────────────────────────
_passed = 0
_failed = 0


def check(label, cond):
    global _passed, _failed
    if cond:
        _passed += 1
        print(f"  ✓ {label}")
    else:
        _failed += 1
        print(f"  ✗ {label}   <-- FAILED")


def main():
    fixture, is_real = _load_fixture()
    n_cards = len(fixture["allCards"])
    print(f"fixture: {'REAL' if is_real else 'synthetic'} session, {n_cards} cards\n")

    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        api = StubApi(root=root, session_filename="_prism_anchor_session.json", keep_backups=20)

        print("[0] contract parity")
        for m in CONTRACT_METHODS:
            check(f"AnchorApi.{m} is callable", callable(getattr(api, m, None)))

        print("[1] defaultFolder")
        df = api.defaultFolder({})
        check("folderPath == root", df["folderPath"] == str(root))
        check("filePath ends with session filename",
              df["filePath"].endswith("_prism_anchor_session.json"))

        print("[2] readSession on empty folder -> data None")
        r = api.readSession({"folderPath": str(root), "filePath": df["filePath"]})
        check("data is None when no file", r["data"] is None)
        check("paths resolved", r["filePath"] == df["filePath"])

        print("[3] writeSession -> readSession round-trip (content verbatim)")
        w = api.writeSession({"folderPath": str(root), "filePath": df["filePath"], "data": fixture})
        check("written == True first time", w["written"] is True)
        r2 = api.readSession({"folderPath": str(root), "filePath": df["filePath"]})
        check("round-trip card count matches", len(r2["data"]["allCards"]) == n_cards)
        check("round-trip content identical",
              json.dumps(r2["data"], sort_keys=True) == json.dumps(fixture, sort_keys=True))

        print("[4] dirty-check (savedAt-only change is a no-op; real change writes + backs up)")
        bumped = dict(fixture, savedAt="2099-01-01T00:00:00.000Z")
        w_noop = api.writeSession({"filePath": df["filePath"], "data": bumped})
        check("savedAt-only change -> written False", w_noop["written"] is False)
        changed = json.loads(json.dumps(fixture))
        changed["allCards"][0]["title"] = changed["allCards"][0]["title"] + " (edited)"
        changed["savedAt"] = "2099-02-02T00:00:00.000Z"
        w_chg = api.writeSession({"filePath": df["filePath"], "data": changed})
        check("real content change -> written True", w_chg["written"] is True)
        check("backup taken on real change", bool(w_chg["backedUp"]))

        print("[5] capped/rotated backups (keep_backups=3)")
        capped = StubApi(root=root / "capdir", session_filename="s.json", keep_backups=3)
        for i in range(6):
            capped.writeSession({"data": {"savedAt": f"t{i}", "allCards": [{"id": f"c{i}"}],
                                          "n": i}})
            time.sleep(0.005)  # distinct-ms backup stamps so 6 writes -> 6 distinct backups
        backups = list((root / "capdir" / "_session_backups").glob("s_*.json"))
        check("backups capped at 3", len(backups) == 3)

        print("[6] clearSession removes file, leaves backups")
        before_clear = Path(df["filePath"]).read_bytes()
        api.clearSession({"filePath": df["filePath"]})
        check("session file removed", not Path(df["filePath"]).exists())
        check("the cleared state is kept as the newest backup",
              sorted((root / "_session_backups").glob("*.json"))[-1].read_bytes() == before_clear)
        check("backups dir still present",
              (root / "_session_backups").exists())

        print("[7] writePrefs -> readPrefs round-trip")
        api.writePrefs({"data": {"lastSessionFilePath": df["filePath"],
                                 "lastSessionFolderPath": str(root), "updatedAt": "now"}})
        # recreate the session file so the path is considered 'existing'
        api.writeSession({"filePath": df["filePath"], "data": fixture})
        pr = api.readPrefs({})
        check("prefs round-trip keeps existing path", pr["data"].get("lastSessionFilePath") == df["filePath"])
        check("no missing-session note while the file exists", "missingSessionFilePath" not in pr["data"])

        print("[8] readPrefs drops stale last-session path")
        api.writePrefs({"data": {"lastSessionFilePath": "/no/such/file_xyz.json",
                                 "lastSessionFolderPath": "/no/such", "keepMe": 1}})
        pr2 = api.readPrefs({})
        check("stale lastSessionFilePath dropped", "lastSessionFilePath" not in pr2["data"])
        check("the missing path is reported, so the page can say so",
              pr2["data"].get("missingSessionFilePath") == "/no/such/file_xyz.json")
        check("non-path keys preserved", pr2["data"].get("keepMe") == 1)

        print("[9] writeAsset + assetUrl")
        wa = api.writeAsset({"folderPath": str(root), "assetPath": "anchor-aaa/pic.png",
                             "fileName": "pic.png", "dataUrl": PNG_DATA_URL})
        asset_file = root / ASSETS_DIRNAME / "anchor-aaa" / "pic.png"
        check("asset file written", asset_file.exists())
        check("asset bytes are real PNG", asset_file.read_bytes().startswith(b"\x89PNG"))
        check("writeAsset returns file uri", wa["url"].startswith("file://"))
        au = api.assetUrl({"folderPath": str(root), "assetPath": "anchor-aaa/pic.png"})
        check("assetUrl resolves existing asset", au["url"] == wa["url"])
        missing_raised = False
        try:
            api.assetUrl({"folderPath": str(root), "assetPath": "anchor-aaa/nope.png"})
        except FileNotFoundError:
            missing_raised = True
        check("assetUrl raises on missing asset", missing_raised)

        # http mode: when served over a localhost server, assets come back as http URLs
        # (a WebKit http origin won't load file://) — names percent-encoded.
        served = StubApi(root=root, session_filename="s.json",
                         server_base="http://127.0.0.1:9999/", served_root=root)
        wah = served.writeAsset({"folderPath": str(root), "assetPath": "anchor-zzz/My Pic (1).png",
                                 "fileName": "My Pic (1).png", "dataUrl": PNG_DATA_URL})
        check("served writeAsset returns http url", wah["url"].startswith("http://127.0.0.1:9999/"))
        check("served asset url percent-encoded under assets/", "%20" in wah["url"] and "/assets/anchor-zzz/" in wah["url"])
        check("served asset url has no file://", not wah["url"].startswith("file://"))
        auh = served.assetUrl({"folderPath": str(root), "assetPath": "anchor-zzz/My Pic (1).png"})
        check("served assetUrl matches writeAsset url", auh["url"] == wah["url"])

        print("[10] chooseSession (stubbed open dialog)")
        check("returns None when dialog canceled", api.chooseSession({}) is None)
        api.stub_open_file = df["filePath"]
        cs = api.chooseSession({})
        check("returns data + fileName on pick",
              cs is not None and cs["fileName"] == "_prism_anchor_session.json"
              and isinstance(cs["data"]["allCards"], list))
        check("a session picked outside a backup folder is opened in place", cs["filePath"] == df["filePath"])
        picked = root / "_session_backups" / "_prism_anchor_session_2026-01-01T00-00-00-000Z.json"
        picked.parent.mkdir(exist_ok=True)
        picked.write_text(json.dumps(fixture), encoding="utf-8")
        api.stub_open_file = str(picked)
        rc = api.chooseSession({})
        restored = Path(rc["filePath"])
        check("a backup picked as the session opens as a copy in the data folder",
              restored.parent == root and restored.name.startswith("restored_")
              and rc["fileName"] == restored.name and rc["folderPath"] == str(root)
              and restored.read_bytes() == picked.read_bytes())
        # the original session's rotation may now prune that backup; the copy is out of its reach
        tight = StubApi(root=root, session_filename="_prism_anchor_session.json", keep_backups=0)
        tight.writeSession({"filePath": df["filePath"],
                            "data": {**fixture, "tagColorOffset": fixture.get("tagColorOffset", 0) + 1}})
        check("rotation removes the backup and leaves the copy", not picked.exists() and restored.exists())
        deep_backup = root / "_session_backups" / "_session_backups" / "older.json"
        deep_backup.parent.mkdir(parents=True)
        deep_backup.write_text(json.dumps(fixture), encoding="utf-8")
        api.stub_open_file = str(deep_backup)
        time.sleep(0.005)  # copies are named by the millisecond
        check("a backup of a backup also lands beside the session, not in a backup folder",
              Path(api.chooseSession({})["filePath"]).parent == root)

        print("[11] chooseMarkdownFolder (stubbed folder dialog) -> recursive text records")
        api.stub_folder = None
        canceled_import = api.chooseMarkdownFolder({})
        check("canceled folder import reports canceled",
              canceled_import["canceled"] is True
              and canceled_import["files"] == [] and canceled_import["images"] == [])

        vault = root / "Native Vault"
        nested = vault / "Nested" / "Deep"
        nested.mkdir(parents=True)
        root_md = vault / "Alpha.md"
        nested_md = nested / "Beta.MD"
        root_md.write_text("**Alpha**\n```\n[Alpha]\nUnicode: 한글\n```\n", encoding="utf-8")
        nested_md.write_text("**Beta**\n```\n[Beta]\n#SCIENCE\n```\n", encoding="utf-8")
        image_dir = vault / "Attachments"
        image_dir.mkdir()
        source_image = image_dir / "Cell Diagram.png"
        source_image.write_bytes(base64.b64decode(PNG_B64))
        (vault / "ignore.txt").write_text("not markdown", encoding="utf-8")
        for hidden in (vault / ".trash" / "Deleted.md", vault / ".obsidian" / "Plugin.md",
                       nested / ".git" / "Old.md", vault / ".Draft.md"):
            hidden.parent.mkdir(parents=True, exist_ok=True)
            hidden.write_text("```\n[Hidden]\n```\n", encoding="utf-8")
        (vault / ".trash" / "Gone.png").write_bytes(base64.b64decode(PNG_B64))
        api.stub_folder = str(vault)
        folder_import = api.chooseMarkdownFolder({})
        imported = folder_import["files"]
        check("selected source folder returned",
              folder_import["folderPath"] == str(vault) and folder_import["canceled"] is False)
        check("only Markdown files returned recursively", len(imported) == 2)
        check("hidden folders and dot-files are left out (.trash, .obsidian, .git)",
              not any("/." in f["webkitRelativePath"] for f in imported + folder_import["images"]))
        check("records sorted with browser-compatible relative paths",
              [f["webkitRelativePath"] for f in imported]
              == ["Native Vault/Alpha.md", "Native Vault/Nested/Deep/Beta.MD"])
        check("serialized text preserves UTF-8", "한글" in imported[0]["text"])
        check("serialized metadata matches source file",
              imported[0]["name"] == "Alpha.md"
              and imported[0]["size"] == root_md.stat().st_size
              and isinstance(imported[0]["lastModified"], int))
        images = folder_import["images"]
        check("supported vault images returned as lightweight descriptors",
              len(images) == 1
              and images[0]["webkitRelativePath"] == "Native Vault/Attachments/Cell Diagram.png"
              and images[0]["sourcePath"] == str(source_image))

        print("[12] copyAsset -> managed per-anchor asset copy")
        copied = api.copyAsset({
            "sourceRoot": str(vault), "sourcePath": str(source_image),
            "folderPath": str(root), "assetPath": "anchor-auto/Cell Diagram.png",
            "fileName": "Cell Diagram.png",
        })
        copied_path = root / ASSETS_DIRNAME / "anchor-auto" / "Cell Diagram.png"
        check("vault image copied under the active session asset root",
              copied_path.read_bytes().startswith(b"\x89PNG")
              and copied["assetPath"] == "anchor-auto/Cell Diagram.png")
        escaped_source = False
        try:
            api.copyAsset({
                "sourceRoot": str(vault), "sourcePath": str(root / "outside.png"),
                "folderPath": str(root), "assetPath": "anchor-auto/outside.png",
            })
        except ValueError:
            escaped_source = True
        check("copyAsset rejects sources outside the selected vault", escaped_source)

        print("[13] exportCards (stubbed folder dialog) -> .md with frontmatter + dedup")
        api.stub_folder = None
        check("canceled export reports canceled", api.exportCards({"cards": fixture["allCards"]})["canceled"] is True)
        api.stub_folder = str(root / "exp")
        (root / "exp").mkdir(parents=True, exist_ok=True)
        ex = api.exportCards({"cards": fixture["allCards"]})
        check("exportedCount == card count", ex["exportedCount"] == n_cards)
        md_files = list(Path(ex["folderPath"]).glob("*.md"))
        check("one .md per card", len(md_files) == n_cards)
        sample = md_files[0].read_text(encoding="utf-8")
        check("frontmatter has prism_anchor_id", "prism_anchor_id:" in sample)
        check("content is fenced", sample.count("```") >= 2)
        # dedup: if any two cards share a title, a "(1)" variant must exist
        titles = [c.get("title") for c in fixture["allCards"]]
        if len(titles) != len(set(titles)):
            names = [f.name for f in md_files]
            check("duplicate titles deduped with (N)", any("(1)." in n for n in names))
        tricky = [
            {"id": "a1", "title": 'The "water cycle"', "content": "x", "source": "s", "folder": "F", "tags": []},
            {"id": "a2", "title": "ATP", "content": "x", "tags": []},
            {"id": "a3", "title": "Atp", "content": "x", "tags": []},
            {"id": "a4", "title": "ATP (1)", "content": "x", "tags": []},
            {"id": "a5", "title": "back\\slash", "content": "x", "tags": []},
        ]
        time.sleep(0.005)  # the export folder is named by the millisecond
        ex2 = api.exportCards({"cards": tricky})
        out = sorted(Path(ex2["folderPath"]).glob("*.md"))
        check("every anchor is its own file, even when titles differ only by case",
              ex2["exportedCount"] == len(tricky) == len(out) == len({f.name.casefold() for f in out}))

        def header_title(path):
            line = next(l for l in path.read_text(encoding="utf-8").splitlines() if l.startswith("title: "))
            return json.loads(line[len("title: "):])

        check("titles with quotes or backslashes survive the YAML header",
              sorted(header_title(f) for f in out) == sorted(c["title"] for c in tricky))

        print("[14] writeProvenanceSession (with + without session_id)")
        wp = api.writeProvenanceSession({"folderPath": str(root),
                                         "data": {"session_id": "anchor_2026-06-25_120000",
                                                  "schema_version": 1, "nodes_finalized": n_cards}})
        prov = root / ".prism" / "provenance" / "sessions" / "anchor_2026-06-25_120000.json"
        check("provenance written at session_id path", prov.exists())
        check("provenance content round-trips",
              json.loads(prov.read_text())["nodes_finalized"] == n_cards)
        check("returns folderPath", wp["folderPath"] == str(root))
        wp2 = api.writeProvenanceSession({"folderPath": str(root), "data": {"schema_version": 1}})
        fallback = list((root / ".prism" / "provenance" / "sessions").glob("anchor_*.json"))
        check("fallback session id used when missing", len(fallback) >= 2)
        home = root / "prov_home"  # one level down, so an escape would still land inside the temp folder
        api.writeProvenanceSession({"folderPath": str(home),
                                    "data": {"session_id": "../../../../outside/escaped"}})
        check("a session_id that is a path stays in the provenance folder",
              (home / ".prism" / "provenance" / "sessions" / "escaped.json").exists()
              and not (root / "outside").exists())

        print("[15] confirmDisengage (stubbed confirm)")
        api.stub_confirm = True
        check("confirmed True", api.confirmDisengage({})["confirmed"] is True)
        api.stub_confirm = False
        check("confirmed False", api.confirmDisengage({})["confirmed"] is False)

        print("[16] a corrupt session file is an error, not an empty session")
        bad = root / "bad.json"
        bad.write_text("{ not json", encoding="utf-8")
        try:
            api.readSession({"filePath": str(bad)})
            raised = False
        except json.JSONDecodeError:
            raised = True
        check("readSession raises on corrupt JSON", raised)

        print("[17] the page reaches the 14 methods and nothing else")
        bare = AnchorApi(root=root, window=object(), server_base="http://127.0.0.1:1", served_root=root)
        public = [n for n in dir(bare) if not n.startswith("_")]  # pywebview skips names that start with _
        check("public callables are exactly the contract",
              sorted(n for n in public if callable(getattr(bare, n))) == sorted(CONTRACT_METHODS))
        check("no public attribute holds an object whose methods would be exposed too",
              all(isinstance(getattr(bare, n), (str, int, type(None)))
                  for n in public if not callable(getattr(bare, n))))

    print()
    if _failed == 0:
        print(f"✅ ALL GREEN — {_passed} passed, 0 failed")
    else:
        print(f"❌ {_failed} FAILED, {_passed} passed")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
