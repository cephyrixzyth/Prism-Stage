# Prism Stage

Prism Stage is a local visual authoring, performance, and projection studio. Start with `python launch.py` and open `http://127.0.0.1:4863/`. To run a show on one computer, press **Present here** (or **P**); see [`docs/single-machine.md`](docs/single-machine.md). Cue timing, scene ratings and playlists, master effects, lyrics, gamepads, LTC and the OBS/NDI route are in [`docs/performing.md`](docs/performing.md). The **Settings** page holds every preference for this machine. See `docs/` for artist and operator guides and `tests/` for automated checks.

## Verification

```sh
node --test tests/*.test.mjs
```

## Third-party materials and licensing

This repository includes bundled playback libraries with their upstream MIT notices in `vendor/`. Factory artwork, example presets, fonts, and imported format samples may have separate authorship or license terms. Review `RESEARCH.md`, `docs/`, and source attribution before redistribution. No blanket license is granted for third-party materials by this project README.

The comparison with the earlier Zonefire project and the preserved historical scaffold are in [`docs/history/zonefire/`](docs/history/zonefire/PRISM-COMPARISON-REVIEW.md).
