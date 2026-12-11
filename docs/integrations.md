# Tempo sync, video sharing and camera effects

These features connect Prism Stage to other music and video software, and let a camera see the performer. Tempo sync and video sharing go through the launcher, so start the studio with `python launch.py` (or the launch shortcut). Camera effects and body control run in the browser and work without the launcher.

Nothing here needs an internet connection during a show.

## Tempo from DJ software and other music apps

Open **Settings → Tempo and autopilot → Tempo source**:

| Source | Follows | Needs |
| --- | --- | --- |
| Tap or typed tempo | The Tap button, the T key or the BPM field | Nothing |
| MIDI clock | A drum machine, DAW, Traktor or any app that sends MIDI clock | The MIDI input chosen under MIDI controls |
| Ableton Link | rekordbox, Serato DJ Pro, Traktor, djay, VirtualDJ, Engine DJ, Mixxx (2.4 and later), Ableton Live, Bitwig, Reason and many phone apps on the same network | LinkPython or Carabiner (below) |
| Pioneer Pro DJ Link | CDJ and XDJ players, DJM mixers with Link, and rekordbox in Performance mode with Pro DJ Link | The same network as the players |

While a source other than tap is chosen, the beat light, autopilot, beat-synced LFOs and strobe, quantised cues and the `prismBeat` values in scenes follow it. **Connection status** at the top of the Connections part of Settings shows what is being followed.

### Ableton Link

Turn Link on in your DJ or music app first. Then give Prism Stage a way to join the Link session, either one of these:

- **LinkPython** (recommended): in a terminal run `py -3 -m pip install LinkPython-extern` on Windows or `python3 -m pip install LinkPython-extern` on macOS and Linux, then restart Prism Stage.
- **Carabiner**: download Carabiner from Deep Symmetry (github.com/Deep-Symmetry/carabiner/releases), start it, and leave it running. Prism Stage talks to it on port 17000.

Prism Stage follows the Link tempo and bar position (4 beats to the bar). With **Send my tempo changes to Link** on, tapping or typing a tempo changes it for every app in the session.

### Pioneer Pro DJ Link

Connect this computer to the same network switch or router as the players. Prism Stage listens for the beat each playing deck sends (UDP port 50001). Choose **Follow player** to lock onto one deck, or leave it on *Whichever player is playing*: Prism Stage stays with the first deck it hears until that deck stops, then moves to the next one that plays.

Pro DJ Link sends tempo and the beat within the bar, including pitch changes. If rekordbox's own lighting or another app on this computer already uses port 50001, the status line says so.

**Which deck it follows.** With *Follow player* on automatic, Prism Stage follows the deck marked as tempo master when the players' status messages reach this computer (port 50002). Players send those only to devices they know about, and Prism Stage only listens and never joins the network as a player, so on many setups they do not arrive. Then it follows the deck that started first and stays with it while it plays. During a blend, choose the deck under *Follow player* if it matters.

### Tempo over OSC

For anything else, such as beat-link-trigger, Mixxx controller scripts, a DAW or a lighting desk, send OSC to the port set under **Listen for OSC**:

- `/prism/bpm 128` sets the tempo.
- `/prism/beat` marks a downbeat now. `/prism/beat 3` marks beat 3 of the bar.
- `/prism/tap` taps the tempo.

## Sharing the picture with other video software

Open **Settings → Video sharing (NDI, Spout, Syphon)** and turn on the outputs you need. Each one shows up in other apps under the **Source name** (default *Prism Stage*).

| Output | Works with | Install once |
| --- | --- | --- |
| NDI | OBS (with the NDI plugin), vMix, Resolume, TouchDesigner, MadMapper, Wirecast, NDI Studio Monitor, on this computer or another one on the network | NDI Tools from ndi.video/tools (includes the NDI runtime) |
| Spout (Windows) | Resolume, TouchDesigner, MadMapper, OBS (with the Spout2 plugin), Notch | `py -3 -m pip install SpoutGL glfw` |
| Syphon (macOS) | Resolume, MadMapper, VDMX, Millumin, OBS (Syphon Client source) | `python3 -m pip install syphon-python` |

Restart Prism Stage after installing. If a library is missing, **Connection status** says exactly what to install, and the other outputs keep working.

The picture is the program after master effects, the dimmer and the flash limiter, the same as the projector windows. **Picture size** and **Frames per second** set how much the computer does; 1280 × 720 at 30 frames a second suits most laptops. Every frame is copied from the browser to the launcher, so on a slower computer choose 960 × 540 or 640 × 360.

## Bringing NDI video in

With NDI Tools installed, the launcher can receive any NDI source on the network: a camera, OBS, a second computer running Resolume or TouchDesigner, or NDI Screen Capture.

1. In the **Workshop**, add a media layer and choose **Camera** as its source.
2. In the live video picker, choose **NDI: *source name***. Sources appear a few seconds after they start on the network; reopen the layer to refresh the list.
3. Press **Start NDI input**. The picture behaves like a camera: fit, mirror, opacity and the person effects below all apply, and every camera layer in the show shares it.

**Stop camera** ends it, and the launcher lets go of the source a few seconds later. Frames travel from the launcher to the browser uncompressed, so a 1080p source costs much more than a 720p one; for a background layer, sending a smaller picture from the other app keeps things smooth. This needs the launcher with its bridge (`launch.py` or the desktop app). The Docker image runs without the bridge, so it has no NDI input.

## Camera person effects

In the **Workshop**, add a media layer, choose **Camera** (or a **Video** clip) as its source and pick an **Effect** under **Person effects**:

- **Cut out the person** hides the background so the visuals show behind the performer.
- **Solid silhouette** fills the person with the fill colour.
- **Glow** draws a soft halo in the outline colour around the person.
- **Outline only** draws just the edge, in the outline colour and width.
- **Trails** leaves fading copies of the person as they move.

**Edge softness** feathers the cut. Mirror, size, angle, opacity and the other layer settings still apply. Person detection runs on this computer with Google's MediaPipe, bundled in `vendor/mediapipe/`. The first use takes a second or two to load; until then the layer stays empty rather than showing the room behind the performer.

Works best with one or two people, lit from the front, against a background that is not the same colour as their clothes.

## Body control

**Settings → Camera effects and body control** lets the performer play the show with their body:

1. Turn on **Body control** and press **Enable camera** in **Body tracking** (the browser asks once).
2. Choose what each movement moves: left hand height, right hand height, hands apart, left–right position and movement energy can each drive a macro or a live control such as intensity, hue, speed, dimmer or the crossfader.
3. Optionally choose an action for **Both hands up for half a second**, such as next cue or strobe. It fires once, then waits until the hands come down.

The meters in **Body tracking** move as you do, which makes it easy to set up. **Smoothing** steadies the values; **Mirror** should stay on when the camera faces the performer. Shoulders and hands need to be in the picture.

## Not included

Native Ableton Link without LinkPython or Carabiner, NDI audio, Spout and Syphon input, and Pioneer CDJ status data such as track titles and waveforms are not built in.
