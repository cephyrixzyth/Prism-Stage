# Running Prism Stage on one computer

Prism Stage no longer needs a second computer, a receiver or even a projector window. Everything below works in the studio tab on the machine you are using.

## Present here

Press **Present here** in the page header, the present button in the monitor transport, or **P**. The program fills the screen (or the browser window, if you turn off *Use fullscreen* in Settings). Move the pointer to bring up the controls bar:

- Back / Go / Cut for the cue list
- Previous, random and next scene
- Pause, freeze, fade to black, blackout
- Slower / faster
- Keyboard shortcut help and exit

**Esc** or a double-click returns to the studio. In Settings you can choose letterbox, crop or stretch, a letterbox colour, how quickly the controls hide, and whether to show the selected **projection output** (with its corners, crop and edge blends) instead of the plain program. That last option lets one laptop drive a single mapped projector.

## Other single-machine tools

- **Floating preview** (picture-in-picture button, **I**) keeps a small always-on-top view of the program while you use other apps.
- **Mini monitor** (monitor button in the header, **M**) shows the program in a corner while you work in the library, workshop, cues or projection pages.
- **Projector windows keep moving when the studio is hidden.** If the studio window is minimised or covered (for example by a full-screen projector window on the same display), rendering switches to a background timer so outputs, recordings and network receivers keep getting frames (*Settings → Playback → Keep rendering when this window is hidden*). If a projector window ever stops receiving frames, it says so on screen.
- **Projector windows** can open straight onto a chosen display. In *Settings → Projector windows*, choose *Detect displays* (Chrome or Edge ask once for permission), pick the display and the window opens sized to cover it. Window size, click-to-fullscreen, pointer hiding and background colour are configurable too.

## Master strip

Under *Scene controls* on the Live stage:

- **Speed** changes how fast visuals evolve (cue hold times and crossfades stay in real seconds). Double-click to reset.
- **Master dimmer** darkens the program before it reaches every output and recording.
- **Tap** sets the tempo; the dot flashes on the beat. **Auto** follows the tempo of the audio input instead (tapping turns it off). **Autopilot** changes scene every N beats (next scene, random scene or next cue, with a choice of crossfade).

## Performance panel

Below the monitor on the Live stage:

- **Macros**: eight faders. Open *Assign macros* to point each one at up to two targets (scene controls, speed, dimmer, look, audio sensitivity, crossfader, strobe) with the range it sweeps.
- **A/B decks**: deck A is the live program; choose a scene for deck B and blend with the crossfader. Deck B has its own intensity, scale, motion and hue. *Auto* fades across over the time set in Settings, *Take B* finishes the fade and hands the running deck B to the program (no restart, no cut) and resets the fader, *A → B* copies the live scene into B. *Preview* shows deck B in a small monitor while the fader is still on A, and keeps it updating through a blackout, so the next look can be checked before anyone sees it. It renders deck B all the time, so leave it off on a slow computer.
- **Snapshots**: eight slots. Press *Store* then a slot to save macro positions, LFO switches, the crossfader and deck B; press a slot to recall it. Slots can be learned to pads.
- **LFOs**: four oscillators (sine, triangle, ramps, square, random steps, smooth random), free-running in hertz or locked to the tempo, each modulating any target. The *Follow* shapes track the audio input instead: level, bass, mids, treble or beat hits push the target up from its set value as that part of the music gets louder, and *Depth* sets how far. In silence the target sits at its set value. Modulation never changes your saved values.
- **Presets**: each LFO and each macro (in *Assign macros*) has a *Presets* menu. Built-in LFO presets include a slow colour drift, breathing intensity, bass pump, flash on beat hits, treble shimmer, wandering motion and beat-locked zooms; built-in macros include Energy, Wash out, Fade to black, Colour wheel and Blend to deck B. Choose *Save current settings as a preset* to keep your own (named after what it does); saved presets appear in every LFO's or macro's menu, travel with the rig file, and *Remove* takes one out. A macro preset sets the name and targets but leaves the fader where it is.
- **Strobe**: latch (**X**) or hold, white / black / colour / invert, free rate or beat-synced.
- **Flash limiter** (Settings → Strobe, flash safety and crossfader, on by default): caps the strobe and softens full-picture brightness swings so the output stays at or under 3 flashes a second (adjustable down to 1). It is an aid, not a guarantee.
- **Learn** (**L**): press Learn, click any button, slider, switch or menu anywhere in the studio, including the Settings page, then move a MIDI knob, hit a pad or press a key. Mappings are listed in the panel and kept on this computer. A learned key takes priority over a built-in shortcut. A MIDI control learned here also takes priority over the older *MIDI controller* panel, and learning it in either place removes it from the other. Pads mapped to buttons and switches light up while they are on (*Settings → Keyboard shortcuts → Light controller pads*).
- **Next up**: while a cue holds, the next cue is loaded in the background and shown in the corner of the program monitor, so *Go* starts without a stall (*Settings → Playback → Load the next cue early*).

## Settings page

The **Settings** page in the sidebar holds every preference. They are saved on this computer, separately from the show, so exporting or opening a show never changes them. Sections:

| Section | What it controls |
| --- | --- |
| Present on this computer | Fullscreen or window, fit, image source, pointer, controls timeout, letterbox colour |
| Projector windows | Target display, cover display, window size, click to fullscreen, pointer, label timeout, background |
| Playback | Speed, frame-rate limit (down to 15 fps for low power), fade-to-black time, key step sizes |
| Master look | Dimmer, brightness, contrast, saturation, hue, soften, invert, monochrome, mirror (rear projection), flip (ceiling mount) |
| Audio response | Sensitivity, noise gate, bass / mid / treble weight, smoothing |
| Tempo and autopilot | BPM, tempo source (tap, MIDI clock, Ableton Link, Pro DJ Link), autopilot, interval, what it picks, crossfade |
| Strobe, flash safety and crossfader | Limiter, max flashes, flash threshold, strobe style, colour, timing, rate, length, auto crossfade time |
| Startup | Page to open, start paused, start in blackout |
| Interface | Accent colour, message duration, frame-rate readout, mini monitor position and size, reduced motion |
| Stills and recording | Image format and quality, recording frame rate and bit rate |
| Keyboard shortcuts | Every shortcut is rebindable; clashes are refused |
| Video sharing | NDI, Spout and Syphon output, source name, picture size and frame rate ([integrations.md](integrations.md)) |
| Camera effects and body control | Hands, position and movement driving macros and controls, plus a gesture action ([integrations.md](integrations.md)) |

Use the search box to find a setting, *Reset section* to restore one group, and *Export / Import rig file* to copy your whole setup (settings, shortcuts, macros, LFOs, saved presets, snapshots and every MIDI mapping) to another computer.

**Storage & backup** at the end of the page shows whether the browser has agreed to keep Prism Stage data when the disk is nearly full (*Keep my data* asks again), how much of the roughly 5-million-character local space each record uses, and how much the clip database holds. *Export show with media* saves a `.prismshow.zip` with the show and every video clip it uses; *Open show* reads it back on any computer. Export does the same automatically for shows that use local clips.

If the studio closes unexpectedly during a show, reopening it within 15 minutes goes back to the same cue, time in the cue, play and blackout state (*Settings → Startup → Resume the show after a crash*).

## Default shortcuts

| Key | Action |
| --- | --- |
| Space | Pause / resume |
| B | Blackout |
| K | Fade to black and back |
| Z | Freeze frame |
| P | Present here |
| O | Open projector window |
| I | Floating preview |
| M | Mini monitor |
| → / Shift → / ← | Go / cut / back in the cue list |
| 1 – 9 | Take that cue |
| . / , / R | Next, previous, random scene |
| ] / [ / \ | Faster, slower, normal speed |
| = / − | Dimmer up / down |
| T / A | Tap tempo / autopilot |
| X | Strobe |
| C / Shift C | Auto crossfade / take deck B |
| L | Learn mode |
| S / Shift R | Save still / record |
| Shift , | Settings |
| Shift / | Shortcut help |

Shortcuts are ignored while you type in a field.
