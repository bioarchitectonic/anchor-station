"""
backend/test_app_serve.py — headless boot/serve check for app.py.

pywebview needs a GUI/WebKit, so the actual window can't open in a headless
Linux box. But everything UP TO webview.start() is testable: we stub the
`webview` module, run app.main(), and then make loopback requests to the
static server app.py started — proving index.html, the ES-module graph, and
the current session are all served correctly, and that AnchorApi is wired in
as the js_api with its window reference set.

This is a LOCAL test of our own HTTP server (127.0.0.1), not web retrieval.

Run:  python3 backend/test_app_serve.py   (from anchor_station/)
"""

from __future__ import annotations

import http.client
import json
import socket
import sys
import types
import uuid
from pathlib import Path
from urllib.parse import urlparse

# ── stub pywebview BEFORE app.main() imports it ──────────────────────────────
_captured = {}


class _FakeWindow:
    pass


def _fake_create_window(title, url, js_api=None, **kw):
    _captured.update(title=title, url=url, js_api=js_api, kw=kw)
    return _FakeWindow()


def _fake_start(*a, **k):
    _captured["started"] = True


_fake_webview = types.ModuleType("webview")
_fake_webview.create_window = _fake_create_window
_fake_webview.start = _fake_start
_fake_webview.OPEN_DIALOG = "OPEN_DIALOG"
_fake_webview.FOLDER_DIALOG = "FOLDER_DIALOG"
sys.modules["webview"] = _fake_webview

import app  # noqa: E402  (backend/app.py; lazy-imports the stubbed webview inside main)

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


def _get(host, port, path):
    conn = http.client.HTTPConnection(host, port, timeout=5)
    conn.request("GET", path)
    r = conn.getresponse()
    body = r.read()
    ct = r.getheader("Content-Type")
    conn.close()
    return r.status, ct, body


def main():
    print("[1] app.main() wires the window without a real GUI")
    app.main()  # fake webview -> returns immediately
    check("create_window titled 'Anchor Station'", _captured.get("title") == "Anchor Station")
    check("serves over http loopback (not file://)", str(_captured.get("url", "")).startswith("http://127.0.0.1:"))
    api = _captured.get("js_api")
    check("js_api is an AnchorApi", type(api).__name__ == "AnchorApi")
    check("api._window set after create_window", getattr(api, "_window", None) is not None)
    check("webview.start() called", _captured.get("started") is True)

    print("\n[2] static server actually serves the module graph + session")
    u = urlparse(_captured["url"])
    host, port = u.hostname, u.port

    s_idx, _, idx_body = _get(host, port, "/index.html")
    check("index.html -> 200", s_idx == 200)
    check("index.html boots the module entry (src/ui/main.js)", b"src/ui/main.js" in idx_body)

    s_js, ct_js, _ = _get(host, port, "/src/ui/app.js")
    check("src/ui/app.js -> 200", s_js == 200)
    check("app.js served with a JS mime (ES modules load)", bool(ct_js) and "javascript" in ct_js)

    s_sess, _, sess_body = _get(host, port, "/data/current/_prism_anchor_session_experiment.json")
    check("session json -> 200", s_sess == 200)
    served_session = json.loads(sess_body)
    served_count = len(served_session["allCards"])
    check("served session has anchors", served_count > 0)

    print("\n[3] AnchorApi (the js_api) is bound to the current session")
    df = api.defaultFolder({})
    check("defaultFolder points at the experiment session",
          df["filePath"].endswith("_prism_anchor_session_experiment.json"))
    rs = api.readSession(df)
    check("readSession matches the session served over HTTP",
          bool(rs["data"]) and len(rs["data"]["allCards"]) == served_count)

    print("\n[4] assets resolve over http (file:// is blocked by the http origin)")
    asset_path = f"_integration/{uuid.uuid4().hex}.png"
    png_data_url = ("data:image/png;base64,"
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
                    "+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
    written = api.writeAsset({"folderPath": str(api._root), "assetPath": asset_path,
                              "fileName": Path(asset_path).name, "dataUrl": png_data_url})
    dest = Path(api._root) / "assets" / asset_path
    try:
        check("writeAsset returns http, not file://",
              written["url"].startswith("http://127.0.0.1:"))
        ua = urlparse(written["url"])
        s_img, _, img = _get(ua.hostname, ua.port, ua.path)
        check("asset loads over loopback -> 200", s_img == 200)
        check("asset is real image bytes (PNG magic)", img.startswith(b"\x89PNG"))
    finally:
        dest.unlink(missing_ok=True)
        try:
            dest.parent.rmdir()
        except OSError:
            pass

    print("\n[5] the server answers its own window only")
    conn = http.client.HTTPConnection(host, port, timeout=5)
    conn.putrequest("GET", "/index.html", skip_host=True)
    conn.putheader("Host", f"elsewhere.example:{port}")  # what a page that rebinds its name to this port sends
    conn.endheaders()
    refused = conn.getresponse().status
    conn.close()
    check("a request addressed to another host name is refused", refused == 403)
    check("folders are not listed", _get(host, port, "/src/")[0] == 404)
    check("the folder that holds index.html still opens", _get(host, port, "/")[0] == 200)

    print("\n[6] an idle connection does not hold up the others")
    idle = socket.create_connection((host, port))
    try:
        answered = _get(host, port, "/index.html")[0]
    except OSError:  # timed out behind the idle connection
        answered = None
    finally:
        idle.close()
    check("a request is answered while another connection sits idle", answered == 200)

    print()
    if _failed == 0:
        print(f"✅ ALL GREEN — {_passed} passed, 0 failed")
    else:
        print(f"❌ {_failed} FAILED, {_passed} passed")
        raise SystemExit(1)


if __name__ == "__main__":
    # A fresh clone has no session: serve a one-anchor stand-in and take it away again.
    # An existing session is used as it is and never written.
    session = app.DATA_DIR / app.SESSION_FILE
    made = not session.exists()
    if made:
        session.parent.mkdir(parents=True, exist_ok=True)
        session.write_text(json.dumps({
            "savedAt": "2026-01-01T00:00:00.000Z",
            "allCards": [{"id": "anchor-test", "title": "Test", "content": "[Test]\nbody",
                          "tags": [], "attachments": []}],
            "fileTree": {}, "collapsedFolders": {}, "cardOrder": [], "tagColorOffset": 0, "manualTagColors": {},
        }), encoding="utf-8")
    try:
        main()
    finally:
        if made:
            session.unlink(missing_ok=True)
            for folder in (session.parent / "assets", session.parent, session.parent.parent):
                try:
                    folder.rmdir()  # only if this run left it empty
                except OSError:
                    pass
