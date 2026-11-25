# ZoneFire Concepts

## Visual

A runnable visual configuration: engine type, parameter graph, color palette, motion/animation, and optional audio bindings.

## Preset

A saved Visual plus metadata (title, tags, author, source format, license). Presets can be imported from external ecosystems (JWildfire `.flame`, Milkdrop `.milk`, etc.) or authored natively.

## Engine

A renderer backend that consumes a Visual graph. Examples: `flame-webgpu`, `flame-jwildfire-sidecar`, `shader-milkdrop`, `ifs-chaotica`.

## Manipulation mode

How the user edits a Visual: **Simple** (sliders + macros), **Graph** (node editor), **Canvas** (direct manipulation), **Performance** (MIDI/OSC/audio macros), **Agent** (natural language / scripted API).

## Audio bus

Normalized analysis stream (RMS, bands, beat, onset, pitch class) fed to visual parameters. Sources: mic, line-in, loopback, file, playlist item.

## Render job

An offline or headless task producing image/video at arbitrary resolution, optionally farmed to sidecar workers.

## Playlist

An ordered sequence of audio sources (local files, URLs, streams) with optional Visual transitions and agent-generated cue points.
