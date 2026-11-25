# feat: ZoneFire Visual Platform — Master Plan

**Created:** 2026-07-01  
**Depth:** Deep  
**MVP focus:** Fractal flames + live preview + audio reactivity  
**Engine strategy:** Hybrid — WebGPU core + importers + JWildfire sidecar for batch HQ render

---

## Summary

ZoneFire is a cross-platform visual studio and runtime: self-hostable, Docker-ready, friendly for beginners and deep enough for power users. Phase 1 delivers a Tauri desktop app with WebGPU fractal-flame preview, audio-reactive macros, and JWildfire/FRACTALLOOT preset import. Later phases add node editing, shader viz, IFS, wallpaper output, AI agents, and preset libraries at scale via import pipelines—not manual authorship.

---

## Problem frame

Reference tools each excel in one lane but fragment the workflow:

| Reference | Core capability |
|-----------|-----------------|
| JWildfire / Swan | Flam3 flames, variations, animation, scripting |
| FRACTALLOOT / LOOP | Large preset corpora |
| Chaotica | IFS quality and workflow |
| Milkdrop | Real-time audio-reactive shaders |
| Wallpaper Engine | Live multi-monitor scenes |
| Electric Sheep | Evolving / genetic visuals |

Users want one product with live preview, export, ultra-high-res render, multiple edit modes, music reactivity, playlists, and optional AI control — on Windows, Linux, macOS, and Docker (Unraid).

---

## Requirements

### R1 — Cross-platform runtime
Desktop builds for Win/Linux/macOS; optional headless Docker service for render farm and web UI.

### R2 — Live preview
Interactive preview at target frame rate with quality/performance profiles.

### R3 — Fractal flame engine (MVP)
WebGPU renderer implementing core Flam3 transform/variation subset; extensible variation registry.

### R4 — Preset import
Import JWildfire `.flame` and FRACTALLOOT packs; map to internal Visual schema with fidelity reporting.

### R5 — Audio reactivity
Mic, device loopback (where OS permits), and file/playlist playback drive normalized AudioBus signals bound to parameters.

### R6 — Manipulation modes (phased)
Phase 1: Simple sliders + macro panels. Phase 2+: node graph, canvas, performance mappings, agent API.

### R7 — Export & render
PNG/JPEG/WEBP live capture; Phase 2+ batch render via JWildfire sidecar and internal tile-based supersampling.

### R8 — Preset library at scale
Target 5k+ presets **per major category** via curated imports, tagging, and deduplication — not hand-built from scratch.

### R9 — Self-host / Docker
Compose stack: API, render workers, preset CDN volume, optional web client.

### R10 — AI programmability (later)
Structured tool API for agents: load preset, tweak params, build playlists, queue renders.

---

## Key technical decisions

### KTD1 — Tauri 2 + React + TypeScript shell
Single UI codebase; Rust backend for audio capture, filesystem, process spawning (JWildfire CLI), and future native hooks.

### KTD2 — WebGPU primary live engine
Low-latency preview and shader-adjacent future. WASM/Rust compute path for heavy iteration when needed.

### KTD3 — Unified Visual graph schema (JSON)
Engine-agnostic IR: nodes (transforms, variations, color, motion), edges, bindings, metadata. Importers compile external formats → IR.

### KTD4 — Hybrid HQ render
Live: WebGPU. Batch ultra-res: optional `jwildfire-sidecar` container/worker executing official JWildfire CLI with same IR export where possible; fallback to internal tile renderer.

### KTD5 — Audio pipeline
Rust: cpal + rubato for capture; shared ring buffer to UI. Analysis: FFT bands, RMS, beat/onset (aubio-like or custom). Bindings via declarative map (no recompile).

### KTD6 — Preset storage
SQLite catalog + content-addressed blob store for `.flame`/assets; manifest JSON for shipped packs; Git LFS or release artifacts for large bundles.

### KTD7 — Docker topology
`zonefire-api`, `zonefire-render-worker`, `zonefire-web` (optional), shared volume `presets/` and `renders/`.

---

## High-level technical design

```mermaid
flowchart TB
  subgraph clients [Clients]
    Desktop[Tauri Desktop]
    Web[Web UI optional]
  end

  subgraph core [ZoneFire Core]
    UI[Manipulation UI]
    Graph[Visual Graph IR]
    Audio[Audio Bus]
    Catalog[Preset Catalog]
  end

  subgraph engines [Render Engines]
    WG[WebGPU Flame Live]
    Sidecar[JWildfire Sidecar Batch]
    Future[Shader / IFS / Wallpaper]
  end

  Desktop --> UI
  Web --> UI
  UI --> Graph
  UI --> Audio
  Graph --> WG
  Graph --> Sidecar
  Graph --> Future
  Catalog --> Graph
  Audio --> Graph
```

### Manipulation mode layering

```mermaid
flowchart LR
  Simple[Simple Sliders] --> IR[Visual Graph IR]
  Nodes[Node Editor] --> IR
  Canvas[Canvas Tools] --> IR
  Perf[Performance Map] --> IR
  Agent[AI / Script API] --> IR
  IR --> Live[Live Engine]
  IR --> Batch[Batch Render]
```

### Phase delivery

| Phase | Deliverable |
|-------|-------------|
| **1 — MVP** | Tauri app, WebGPU flame preview, audio reactivity, `.flame` import, slider UI, PNG export |
| **2** | Node graph, preset browser 1k+, JWildfire sidecar Docker, high-res jobs |
| **3** | Milkdrop lane, Chaotica import, wallpaper/output mode |
| **4** | AI agent tools, playlist orchestration, web self-host polish, 5k+ preset packs |

---

## Output structure

```text
zonefire/
  apps/desktop/           # Tauri shell
  packages/core/          # Visual IR, bindings, catalog types
  packages/engine-flame/  # WebGPU flame renderer
  packages/engine-audio/  # Analysis + binding eval
  packages/presets/       # Import parsers, manifests
  packages/ui/            # Shared React (phase 2)
  docker/                 # Compose, sidecar images
  presets/manifests/      # Shipped pack indexes
  docs/plans/
```

---

## Implementation units

### U1. Monorepo & Tauri scaffold
**Goal:** Runnable empty shell on Win/Linux/macOS.  
**Files:** `package.json`, `apps/desktop/`, workspace config, `README.md`  
**Verification:** `pnpm dev` opens window; WebGPU capability probe logs result.

### U2. Visual graph IR & flame importer stub
**Goal:** TypeScript schema for Visual; parse JWildfire `.flame` header/transform list into IR with warnings.  
**Files:** `packages/core/src/visual.ts`, `packages/presets/src/jwildfire/`  
**Test scenarios:** Import sample `.flame`; unknown variation → warning not crash; round-trip serialize.

### U3. WebGPU flame renderer (subset)
**Goal:** Live preview for 10–20 core variations, affine + final transform, palette.  
**Files:** `packages/engine-flame/src/`  
**Test scenarios:** 1080p60 preview; parameter tweak < 16ms UI lag; black fallback if WebGPU unavailable.

### U4. Audio bus & bindings
**Goal:** Mic + file playback analysis; map RMS/bands to IR params.  
**Files:** `packages/engine-audio/`, Tauri Rust audio capture  
**Test scenarios:** Beat flash macro; band-driven hue; silence → decay.

### U5. Simple manipulation UI
**Goal:** Preset load, macro sliders, audio binding panel, fullscreen preview.  
**Files:** `apps/desktop/src/`  
**Test scenarios:** Load imported preset; adjust brightness; bind bass to zoom.

### U6. Export & Docker skeleton
**Goal:** PNG snapshot; `docker compose` with API placeholder + sidecar stub.  
**Files:** `docker/compose.yml`, export command  
**Test scenarios:** Export 4K PNG; container starts and healthchecks.

---

## Scope boundaries

### In scope (Phase 1)
Flame preview, basic import, audio macros, desktop run, export, Docker skeleton.

### Deferred for later
Node editor, Chaotica/Milkdrop engines, YouTube loopback, AI agent, 5k preset packs, wallpaper multi-monitor.

### Outside product identity
Steam marketplace clone; social network; cloud-only SaaS requirement.

---

## Risks & mitigation

| Risk | Mitigation |
|------|------------|
| JWildfire variation parity gap | Variation registry + sidecar for HQ; import fidelity report |
| OS audio loopback fragmentation | Document per-OS setup; file/playlist fallback |
| 5k preset size | Manifest packs + LFS; lazy download |
| Scope explosion | Strict phase gates; MVP already chosen |

---

## Open questions

1. License for redistributing FRACTALLOOT packs — verify per-pack before ship.
2. JWildfire CLI redistribution in Docker — use user-mounted JAR or build-from-source path.
3. Beat detection library choice (Rust aubio vs WASM) — decide in U4 spike.
