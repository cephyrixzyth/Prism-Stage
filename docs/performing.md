# Performing with Prism Stage

This guide covers the performance tools added after the November 2026 review of other VJ and show tools: audio tuning, tempo, cue timing, scene marks, master effects, text overlays, timecode, gamepads, recording options and getting Prism into OBS, Zoom or NDI. For presenting on one computer, macros, LFOs and A/B decks, see [single-machine.md](single-machine.md).

## Audio input

Choose the source under **Audio input** on the Live stage:

- **Microphone / line in** shows an **Input device** menu, so you can pick an audio interface instead of the built-in mic. The choice is remembered.
- **Tab or system audio** listens to sound you share from a browser tab or the whole screen (Chrome and Edge). Pick the tab playing Spotify, YouTube or a DJ web app, and tick *Share audio*. No loopback driver is needed.
- **Local audio file** and **Internal pulse** work as before.

*Settings › Audio response* has sensitivity, gate, band weights, smoothing, and now separate **attack** and **release** (fast rise, slow fall gives a glow after each hit) and the **hit detection** threshold.

*Settings › Audio analysis* sets the **FFT size** (512 to 8192), the analyser's own smoothing, and the **crossover frequencies** between bass, mid and treble. The defaults match earlier versions (250 Hz, 2.5 kHz, 12 kHz).

Every scene receives two new values: `hit`, a pulse that jumps to 1 on each detected onset and decays, and `presence`, a slow average of how loud the music has been.

## Tempo

Tap tempo, the BPM readout and the autopilot are on the Live stage. In *Settings › Tempo and autopilot*:

- **Tempo source: MIDI clock** follows clock from a DJ app, drum machine or DAW on the MIDI input chosen under *MIDI controls*. Start resets the beat count; tempo updates about twice a second.
- **Beats per bar** sets the bar length for bar-synced features.
- **Autopilot and random choose from** limits automatic picks to every scene not marked *never auto-pick*, 3-star scenes, 5-star scenes, or the playlist chosen on the Live stage.

Shaders receive the tempo in `prismBeat`: `x` is the beat phase (0 to 1), `y` the bar phase, `z` the BPM and `w` the hit pulse.

## Cue timing

Each row in the **Cue list** has a gear button. Open it to set:

| Option | What it does |
| --- | --- |
| Fade time | This cue's own crossfade, from 0 to 60 s. Empty uses the show crossfade. **Cut next** still cuts. |
| Fade curve | Linear, smooth S-curve, slow start or slow end. |
| Transition | Crossfade, dip to black, dip to white, wipe left, right or down, iris open, or push. |
| Moves on | After the hold time (as before), straight after its fade (auto-follow), or wait for Go. |
| Pre-wait | Seconds between Go and the take. The status line counts it down. |
| Notes | Operator notes, shown under the cue controls while the cue runs. |

*Settings › Cues › Go waits for* can hold manual Go presses until the next beat or bar, so takes land on the music. Timer advances and timecode chase are never delayed by this setting.

The gear turns gold when a cue has its own settings. Older show files open unchanged.

## Scene marks and playlists

Under the program monitor there is a marks bar for the scene on air:

- **Stars** (1 to 5) and a **colour label**. Both show on the scene's card in the library.
- **Never auto-pick**: autopilot and Random skip this scene. Manual next and previous still reach it.
- **Set hotkey**: press a key to make it take this scene live. Keys already used by a shortcut are refused; Backspace clears.
- **Playlist**: create named playlists, then **+ Playlist** adds the scene on air. Choose *Playlist* as the autopilot pool to run a set from it.
- **Variations** renders eight versions of the scene with nearby intensity, scale, motion and hue. Click one to take it live, or Shift-click to add it to the cue list.

The library's marks filter (beside the engine filter) shows rated scenes, a colour, a playlist, or the scenes you have excluded. Marks are kept on this computer, apart from the show, so your ratings follow you between shows.

## Master effects

*Settings › Master effects* applies to the finished program before the master look, so it reaches the monitor, projector windows, network receivers and recordings:

- Mirror (left half, top half or four-way)
- Kaleidoscope with 2 to 16 segments and a spin rate
- RGB split, fixed or driven by the bass
- Pixelate, trails and zoom
- CRT screen: a curved tube with scanlines, an RGB aperture mask and darker edges, from subtle to full

**Shift X** turns every master effect off. Each slider has an id, so **Learn** can map them to MIDI knobs or keys.

## Text and lyrics

Open **Text and lyrics** under the performance panel on the Live stage. Type a line and press Enter to show it, or paste lyrics with one line per row and step through them with **N** (next), **Shift N** (previous) and **H** (hide). Click a line in the list to jump to it. Typeface, size, colour, position, alignment, a dark band and the fade time are in *Settings › Text and lyrics overlay*.

## Live video sources

In a Media layer with the **Live camera or screen** source, a menu above **Enable camera** lists the attached cameras plus **Screen, window or tab**. Screen capture lets another app, a slide deck or a browser tab become a layer, the same idea as Hydra's screen source.

## Gamepad

Turn on *Settings › Gamepad* and press any button on an Xbox or PlayStation-style controller. By default:

| Button | Action |
| --- | --- |
| A / Cross | Tap tempo |
| B / Circle | Blackout |
| X / Square | Strobe |
| Y / Triangle | Random scene |
| Bumpers | Previous and next scene |
| Back / Start | Fade to black, pause |
| D-pad | Dimmer up and down, previous and next cue |
| Left stick left/right | A/B crossfader |
| Right stick up/down | Macro 1 |

Every button can run any shortcut action, and each stick and trigger can move the crossfader, dimmer, any macro, LFO 1 depth or the strobe rate.

## Timecode

*Cue list › Show clock* can now chase **LTC** (SMPTE linear timecode) from an audio input as well as MIDI timecode. Tick **Follow LTC timecode from an audio input** and pick the interface input carrying the LTC track. It uses its own audio connection, so the visuals can keep listening to the music input. The frame rate (24, 25, 29.97 drop-frame or 30) is detected from the signal.

## Performance and quality

- *Settings › Interface › Performance HUD* (**Shift H**) shows frames per second, render time per frame with a graph, slow frames, program size, render scale and the graphics card.
- *Settings › Playback* has **Quality presets** (Low, Medium, High, Show), a **Render scale** from 25 to 200%, **adaptive scaling** that steps down 10% at a time when frames run long, and a **battery saver** that caps to 30 fps while a laptop is unplugged. Scale changes apply from the next scene change, so the picture never jumps mid-scene.

## Recording

*Settings › Stills and recording* adds a **format** (automatic WebM, VP9, AV1 or MP4 H.264 where the browser can encode it, falling back to automatic otherwise), a **recording size** (program, half, 720p, 1080p or 2160p height) and a **file name pattern** with an optional date and time.

## Shadertoy import

In the Workshop's ISF shader layer, paste single-pass Shadertoy code (anything with a `mainImage` function) and press **Apply source**. Prism wraps it as ISF with `iTime`, `iResolution`, `iFrame`, `iDate`, `iChannel0` (audio spectrum), `iChannel1` (waveform), `iChannel2` (the layer below) and `iChannel3` (spectrum). Multi-buffer shaders need converting by hand. Keep the original author's credit and licence.

## Prism into OBS, Zoom, streams and NDI

Prism Stage can send NDI, Spout and Syphon itself through the launcher; see [Sharing the picture with other video software](integrations.md#sharing-the-picture-with-other-video-software). OBS is still the route into Zoom, Teams, Meet and streams, and works without installing anything in Prism:

1. Open a projector window (**O**) or use **Present here** in a browser window without fullscreen.
2. In OBS, add a **Window Capture** (macOS: *macOS Screen Capture* with the window) of that projector window. Crop the title bar if needed.
3. To use Prism in **Zoom, Teams or Meet**, press **Start Virtual Camera** in OBS and choose *OBS Virtual Camera* in the call.
4. For **NDI**, install the DistroAV (formerly obs-ndi) plug-in and enable *NDI Main Output* in OBS. Resolume, vMix, TouchDesigner and other NDI apps on the network can then receive Prism.
5. For **Syphon** (macOS) or **Spout** (Windows), use the Syphon or Spout plug-ins for OBS the same way.

A browser source in OBS pointing at `http://127.0.0.1:4863/output.html` does not work on its own, because projector windows are fed by the studio tab. Window capture is the reliable route.

## Remote control, lights and projectors

OSC, a REST API, a phone and tablet remote, DMX lights over Art-Net or sACN, and PJ-Link projector control are described in [Remote control, lights and projectors](control-bridge.md).

## Music videos, GIFs and the cue timeline

- **Music video.** In the Scene workshop's **Animation render queue**, choose a song and **Queue music video**. The composition is rendered frame by frame while the song is analysed at exactly the same moments, then saved as one WebM file with the sound. A slow computer gives the same result as a fast one. It needs a browser with WebCodecs encoding, such as Chrome or Edge. [Workshop](workshop.md)
- **Animated GIFs and image sequences.** A media layer's **Animated GIF or image sequence** button turns an animated GIF, WebP or PNG, or a set of numbered stills, into a local clip that loops, trims and changes speed like video. [Media layers](media-lab.md)
- **Cue timeline.** The Cue list shows every cue as a block on a timeline. Click to jump, double-click to take a cue, and drag a cue's right edge to change its hold. **Line up with a song** draws a song's waveform underneath. [Cue list](cue-performance.md)

## Not built yet

Denon DJ sync, NDI receiving and Pioneer CDJ track data such as titles and waveforms are not built in. Ableton Link, Pro DJ Link, NDI, Spout and Syphon output and camera person effects are in [Tempo sync, video sharing and camera effects](integrations.md).
