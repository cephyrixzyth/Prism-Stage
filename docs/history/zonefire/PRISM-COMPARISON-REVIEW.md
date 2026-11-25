# Zonefire to Prism Stage comparison

Review date: 2026-11-24  
Sources: the prior Zonefire folder inventory and Prism Stage source at this repository commit. This is a scope and preservation review, not a feature-equivalence test.

## Summary

Prism Stage is the active, substantially expanded successor project. Zonefire's directory was an earlier Phase 1 scaffold. Its main product ideas have been considered, but its visual-graph proposal and roadmap are retained here as historical reference. Zonefire's implementation is not merged into Prism runtime.

## Zonefire ideas and Prism status

| Zonefire concept | Prism Stage status | Review note |
| --- | --- | --- |
| Flame authoring and JWildfire `.flame` import | Present | Prism has flame editing, spatial transforms, expressions, mutation tools, import and export paths. Verify importer-specific fidelity per source file. |
| Audio analysis and parameter bindings | Present | Prism supports audio-reactive layers and media, but it does not adopt Zonefire's exact normalized `AudioBusFrame` / `VisualGraph` contract. |
| Shared engine-neutral visual graph | Not clearly present as a common typed contract | Candidate architectural improvement if Prism needs more interchangeable render backends or stable interchange. Prism already has persisted artwork/show models; migration should be deliberate. |
| Import fidelity warnings | Partly present | Prism documents compatibility boundaries for MilkDrop and flame formats. A consistent structured per-import warning report could improve user feedback. |
| PNG export and offline rendering | Present | Prism has still capture, PNG sequence rendering, and high-density flame still workflows. The old JWildfire sidecar proposal is an optional future path for render quality or throughput. |
| Preset catalog | Present and expanded | Prism ships 3,096 editable artworks across 25 collections plus examples. Zonefire's starter manifest is retained only as historical source material. |
| MilkDrop / shader visualization | Present | Prism has a two-deck mixer, shader tools, feedback, sprites, and documented compatibility tests. |
| Multi-display and network projection | Present | Prism has local output windows, projection mapping, and paired network receivers. Venue frame lock and optics remain hardware qualification items. |
| Node graph / IFS-Chaotica / AI API / Docker render farm | Not present as Zonefire working code | These were roadmap directions in the Zonefire plan, not completed Zonefire capabilities. Re-evaluate individually against Prism product goals. |

## What was moved

Preserved under this folder: Zonefire README, strategy, concepts, master plan, desktop UI scaffold, shared type model, flame/audio/preset package source, package manifests, starter manifest, lockfile and Docker compose sketch. These files are archival references and are not wired into Prism runtime.

## What was excluded

- `node_modules`, including nested package copies and Vite caches: generated dependency installations; reproduce from the lockfiles if needed.
- Git metadata: Zonefire was not a Git checkout, so no history or branches were available to migrate.
- Build output, logs, machine-local data, and generated caches: none were identified as unique source deliverables.
- External reference-application installers: not stored inside the Zonefire project and not added to the Prism repository.

## Publication and license notes

The Prism GitHub repository is private. Zonefire source is included as internal historical project material; Zonefire's own README says its license is TBD. Do not redistribute Zonefire or third-party preset content publicly until licensing is reviewed. The broader Prism repository also contains sample artwork with separate terms; review its attribution and licensing before making it public.
