# ZoneFire

Cross-platform visual studio: fractal flames, audio-reactive performance, preset libraries, and high-resolution rendering — local, self-hosted, or Docker on Unraid.

## Status

**Phase 1 (MVP) in progress:** fractal flames + live WebGPU preview + audio reactivity + JWildfire preset import.

## Quick start

```bash
npm run install:app
npm run dev
```

Install runs only in `apps/desktop` (no workspace symlinks — works on network drives like `Z:`).

Requires Node 20+ and a WebGPU-capable GPU/driver.

**Network drive note:** `Z:` (and other SMB shares) often block symlinks. Either clone to a local disk (`C:\dev\zonefire`), enable **Windows Developer Mode** (Settings → System → For developers), or rely on `.npmrc` `install-links=false` in this repo.

## Architecture

See `STRATEGY.md`, `CONCEPTS.md`, and `docs/plans/2026-07-01-001-feat-zonefire-platform-plan.md`.

## Docker (skeleton)

```bash
docker compose -f docker/compose.yml up
```

## License

TBD — preset packs retain their original licenses on import.
