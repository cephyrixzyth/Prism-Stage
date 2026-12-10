# Prism Stage

Prism Stage is a local visual authoring, performance, and projection studio. Start with `python launch.py` and open `http://127.0.0.1:4863/`. To run a show on one computer, press **Present here** (or **P**); see [`docs/single-machine.md`](docs/single-machine.md). Cue timing, scene ratings and playlists, master effects, lyrics, gamepads, LTC and the OBS/NDI route are in [`docs/performing.md`](docs/performing.md). Ableton Link, Pioneer Pro DJ Link, NDI, Spout and Syphon output, camera person effects and body control are in [`docs/integrations.md`](docs/integrations.md). AI assistants that speak MCP can run a show through `prism_mcp.py`; see [AI assistants](docs/control-bridge.md#ai-assistants-mcp). The **Settings** page holds every preference for this machine. See `docs/` for artist and operator guides and `tests/` for automated checks.

## Docker and Unraid

Run the browser studio with `docker run -d --name prism-stage -p 4863:4863 ghcr.io/cephyrixzyth/prism-stage:latest`, then open port 4863. See [Docker and Unraid setup](docs/docker-unraid.md) for HTTPS, browser storage, and workstation integrations.

## Verification

```sh
node --test tests/*.test.mjs
```

Browser checks in `tests/*.cjs` run against a started studio (`python3 launch.py --no-browser`). They wait for the studio's ready marker, up to 120 s by default; set `PRISM_READY_TIMEOUT` (milliseconds) on slow machines. Set `PRISM_URL` to point them at a studio on another address.

The [CI workflow](.github/workflows/ci.yml) runs the unit tests and a core set of browser checks on every push to `main` and every pull request.

## Local server

`launch.py` listens on loopback only and serves just the studio's runtime assets: top-level pages, scripts, styles and data, plus `docs/`, `evidence/`, `examples/`, `fonts/`, `preset-thumbs/`, `thumbs/` and `vendor/`. Git metadata, dotfiles, `tests/`, `tools/`, archived history, directory listings and any other file in the checkout return 404. The MediaPipe runtime and models in `vendor/mediapipe/` are served by name from `RUNTIME_FILES`. A new runtime folder or file type has to be added to `RUNTIME_DIRS`, `RUNTIME_SUFFIXES` or `RUNTIME_FILES` in `launch.py`.

## Portable release

The portable release folder holds `START HERE.html`, `SHA256SUMS.txt`, `Documentation/`, `Reference Apps/`, the editable `prism-stage/` folder and `Prism Stage.zip`. From an up-to-date, clean checkout, rebuild and verify it with:

```sh
python3 tools/build-portable.py "/path/to/Prism Stage"      # Windows: py -3 tools\build-portable.py "C:\Apps\Prism Stage"
```

This replaces `prism-stage/` with the committed files (without `docs/history/`), writes `Prism Stage.zip`, regenerates `SHA256SUMS.txt` (skipping macOS `._*` files and any Git working copy inside the folder) and checks every checksum and every local link in `START HERE.html`. Add `--check` to verify an existing copy without changing it; the shipped `prism-stage/tools/build-portable.py` can verify the release it sits in.

## Third-party materials and licensing

Original Prism Stage code and artwork are available under the [MIT License](LICENSE). Third-party material retains its own terms. This repository includes bundled playback libraries with their upstream MIT notices in `vendor/`, and the MediaPipe Tasks Vision runtime and two models (Apache License 2.0) in `vendor/mediapipe/`. Factory artwork, example presets, fonts, and imported format samples may have separate authorship or license terms. Review `RESEARCH.md`, `docs/`, and source attribution before redistribution. No blanket license is granted for third-party materials by this project README.

The comparison with the earlier Zonefire project and its preserved scaffold are kept in local copies under `docs/history/zonefire/`, which Git ignores and this repository does not publish.
