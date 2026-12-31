# Third-party components

Anchor Station (the original code in this repository) is licensed under
the MIT License — see `LICENSE`. It builds on a small number of third-party
components, which are **not** covered by Anchor Station's license and keep their
own terms.

## Front-end — none

The front-end (`index.html` + `src/`) is **fully self-contained**: vanilla
ES modules, no framework, no bundler, no CDN, no web fonts, and no network
calls. It uses only the browser/WebKit platform itself.

## Runtime (desktop window)

The native-window wrapper (`backend/app.py`) uses one third-party package;
everything else it touches is the Python standard library.

| Component | Used for | License |
|-----------|----------|---------|
| pywebview | native desktop window + JS↔Python bridge (`backend/app.py`) | BSD-3-Clause |
| PyObjC | the macOS WebKit backend (pulled in automatically by pywebview on macOS) | MIT |

## Development / tests only (not shipped, not required to run)

| Component | Used for | License |
|-----------|----------|---------|
| Node.js | running the JavaScript test suites | (dev runtime, not bundled) |
| jsdom | headless DOM for the UI integration tests | MIT |

Only the original Anchor Station source code is offered under the MIT License.
Each third-party component remains under its own terms.

Anchor Station is part of THE BIO-ARCHITECTONIC.
