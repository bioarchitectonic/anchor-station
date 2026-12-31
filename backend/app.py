"""
backend/app.py — PRISM Anchor Station pywebview bootstrap (first runnable Python build)

Run on macOS:
    pip install pywebview          # + pyobjc on mac (pulled in automatically)
    cd anchor_station/backend
    python3 app.py

What it does
------------
1. Serves the modular front-end (index.html + src/*) over a localhost HTTP
   server. This is deliberate: pywebview loads a local file via file://, and
   browser engines block ES-module imports (`import './app.js'`) over file://.
   Serving over http://127.0.0.1 makes the module graph load normally.
2. Creates the webview window with AnchorApi as the js_api. pywebview injects
   window.pywebview.api regardless of URL, so src/platform/contract.js detects
   the 'pywebview' route and binds the 14 methods to this Python backend.

Config via env (all optional):
    PRISM_DATA_DIR       data folder (default: anchor_station/data/current)
    PRISM_SESSION_FILE   session filename in that folder
                         (default: _prism_anchor_session_experiment.json)
    PRISM_KEEP_BACKUPS   capped-backup count (default: store.DEFAULT_KEEP_BACKUPS=20)
"""

from __future__ import annotations

import functools
import http.server
import os
import threading
from pathlib import Path

from anchor_api import AnchorApi
from store import DEFAULT_KEEP_BACKUPS

HERE = Path(__file__).resolve().parent          # .../anchor_station/backend
APP_ROOT = HERE.parent                           # .../anchor_station  (holds index.html + src/)
INDEX_REL = "index.html"

DATA_DIR = Path(os.environ.get("PRISM_DATA_DIR", APP_ROOT / "data" / "current"))
SESSION_FILE = os.environ.get("PRISM_SESSION_FILE", "_prism_anchor_session_experiment.json")
KEEP_BACKUPS = int(os.environ.get("PRISM_KEEP_BACKUPS", str(DEFAULT_KEEP_BACKUPS)))


class _Handler(http.server.SimpleHTTPRequestHandler):
    """Serves the app to its own window only. A page elsewhere that points a host name at this
    port (DNS rebinding) sends that name as Host, so anything but this loopback address is
    refused. Folders are never listed."""

    def send_head(self):
        if self.headers.get("Host") != f"127.0.0.1:{self.server.server_address[1]}":
            self.send_error(403)
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)
        return None


def _start_static_server(root: Path) -> int:
    """Serve `root` on 127.0.0.1:<ephemeral> in a daemon thread; return the port.
    One thread per connection, so an idle connection cannot hold up the window's requests."""
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(_Handler, directory=str(root)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd.server_address[1]


def main():
    try:
        import webview
    except ImportError:
        raise SystemExit(
            "pywebview is not installed.\n"
            "    pip install pywebview\n"
            "(macOS also needs pyobjc, which pip pulls in automatically.)"
        )

    if not (APP_ROOT / INDEX_REL).exists():
        raise SystemExit(f"index.html not found at {APP_ROOT / INDEX_REL}")

    port = _start_static_server(APP_ROOT)
    base = f"http://127.0.0.1:{port}"
    # ?host=pywebview tells src/ui/main.js to wait for the bridge before picking a backend.
    url = f"{base}/{INDEX_REL}?host=pywebview"

    # server_base + served_root let AnchorApi hand back http asset URLs instead of
    # file:// (which a WebKit http origin refuses to load). APP_ROOT is what the
    # static server serves, and DATA_DIR (assets) lives under it.
    api = AnchorApi(root=DATA_DIR, session_filename=SESSION_FILE, keep_backups=KEEP_BACKUPS,
                    server_base=base, served_root=APP_ROOT)
    window = webview.create_window(
        "Anchor Station",
        url,
        js_api=api,
        width=1440,
        height=900,
        min_size=(900, 600),
    )
    api._window = window          # the dialog methods (chooseSession/exportCards/confirm) need this
    webview.start()


if __name__ == "__main__":
    main()
