# Remote control, lights and projectors

Prism Stage can be driven from other devices and can drive lights and projectors. All of this goes through the small control bridge built into `launch.py`, so start the studio with `python launch.py` (or the launch shortcut) on the computer running the show. Without the launcher, for example when the files are opened from another web server, the panels say the bridge is not running and nothing else changes.

Open **Settings** and scroll to **Connection status**, **Remote control and OSC**, **Projectors (PJ-Link)**, **Light fixtures** and **Lights (DMX)**. Every option is saved on this computer and travels in an exported rig file.

## More than one studio tab

Only one studio tab runs the bridge at a time: the one opened first. It takes
the remote, OSC and REST commands and sends the lights, the video share, the
phone's state and tempo changes to Link. Other studio tabs say "another studio
tab is in charge" under Settings › Connection status. Close the first tab and
the next one takes over within about a second.

If the launcher restarts while the studio is open, the studio sends its
settings again on its own; there is no need to reload.

## Phone and tablet remote

1. Turn on **Phone and tablet remote**. The default port is 4864.
2. **Connection status** shows the address to open, such as `http://192.168.1.20:4864/`, and the PIN. The PIN changes each time Prism Stage starts unless you set your own **Remote PIN** (4 to 12 digits).
3. On the phone, open the address on the same Wi-Fi network and enter the PIN.

The remote has Go, Back and Cut, blackout, fade, freeze, play, tap tempo, autopilot, strobe, scene stepping, the A/B decks, the master dimmer and crossfader, all eight macros, every cue, a scene grid and a text field for the lyrics overlay. **Every action** lists the remaining keyboard actions. The scene grid shows the active playlist, else scenes rated three stars or more, else the scenes in the cue list. A small picture of the program refreshes up to the rate set in **Picture on the remote**.

Anyone on the network who knows the PIN can run the show. Eight wrong PINs from one device lock it out for a minute. The remote port serves only the remote page and its PIN-checked commands, never the studio, files or settings. Turn the remote off when you do not need it. Your computer's firewall may ask to allow Python on the network the first time.

## OSC

Turn on **Listen for OSC** and set the port (9000 by default). TouchOSC, Open Stage Control, QLab, Bitfocus Companion (Stream Deck), lighting desks and DAWs can then send these messages. Buttons act when their value is above 0.5, so a button that sends 1 on press and 0 on release fires once.

| Address | What it does |
| --- | --- |
| `/prism/go` | Next cue with the crossfade |
| `/prism/cut` | Cut to the next cue |
| `/prism/back` | Previous cue |
| `/prism/cue/3` or `/prism/cue 3` | Take cue 3 |
| `/prism/blackout`, `/prism/play`, `/prism/freeze`, `/prism/fade`, `/prism/strobe`, `/prism/autopilot`, `/prism/tap` | The matching button |
| `/prism/scene/next`, `/prism/scene/prev`, `/prism/scene/random` | Step through the library |
| `/prism/macro/1 0.5` | Set macro 1 to 50% |
| `/prism/set/look.dimmer 0.8` | Set a control, 0 to 1 across its range |
| `/prism/raw/look.hue 45` | Set a control in its own units |
| `/prism/action/<id>` | Any action from the table below |
| `/prism/text "Hello"` | Show a line on the text overlay (an empty string hides it) |
| `/prism/bpm 128` | Set the tempo, for DJ software or scripts that send tempo over OSC |
| `/prism/beat` or `/prism/beat 3` | Mark a downbeat now, or beat 3 of the bar (counting from 1) |

Ableton Link, Pioneer Pro DJ Link, NDI, Spout and Syphon are in [integrations.md](integrations.md).

Set **Send OSC feedback to** and its port to receive changes back: `/prism/scene`, `/prism/cue`, `/prism/bpm`, `/prism/dimmer`, `/prism/crossfader`, `/prism/speed`, `/prism/playing`, `/prism/blackout`, `/prism/autopilot`, `/prism/strobe`, `/prism/frozen` and `/prism/macro/1` to `/prism/macro/8`. Use them to light buttons and move faders on a control surface.

### Controls for `/prism/set`

| Id | Control | Range |
| --- | --- | --- |
| `control.intensity` | Intensity | 0 to 1 |
| `control.scale` | Scale | 0 to 1 |
| `control.motion` | Motion | 0 to 1 |
| `control.hue` | Hue shift | 0 to 1 |
| `playback.speed` | Speed | 0.1 to 4 |
| `look.dimmer` | Master dimmer | 0 to 1 |
| `look.brightness` | Brightness | 0 to 2 |
| `look.contrast` | Contrast | 0 to 2 |
| `look.saturation` | Saturation | 0 to 3 |
| `look.hue` | Hue rotate | -180 to 180 |
| `look.blur` | Soften | 0 to 12 |
| `audio.gain` | Audio sensitivity | 0 to 4 |
| `perf.crossfader` | A/B crossfader | 0 to 1 |
| `strobe.rate` | Strobe rate | 0.5 to 20 |
| `strobe.duty` | Strobe length | 0.05 to 0.9 |

### Actions for `/prism/action`

Opening windows, presenting fullscreen, Learn, Settings and the help panel need a click in the studio, so remote controllers cannot run them.

| Id | Action |
| --- | --- |
| `togglePlay` | Pause or resume animation |
| `blackout` | Blackout |
| `fadeBlack` | Fade to black and back |
| `freeze` | Freeze frame |
| `present` | Present on this screen |
| `openOutput` | Open projector window |
| `pip` | Floating preview window |
| `miniMonitor` | Show or hide mini monitor |
| `nextCue` | Go to next cue (crossfade) |
| `cutCue` | Cut to next cue |
| `prevCue` | Back to previous cue |
| `nextScene` | Next scene in library |
| `prevScene` | Previous scene in library |
| `randomScene` | Random scene |
| `speedUp` | Speed up |
| `speedDown` | Slow down |
| `speedReset` | Normal speed |
| `dimUp` | Master dimmer up |
| `dimDown` | Master dimmer down |
| `tap` | Tap tempo |
| `autopilot` | Autopilot on or off |
| `strobe` | Strobe on or off |
| `xfadeAuto` | Auto crossfade A ↔ B |
| `swapAB` | Take deck B live |
| `learn` | Learn mode for MIDI and keys |
| `textNext` | Show next text or lyric line |
| `textPrev` | Show previous text line |
| `textClear` | Hide text overlay |
| `fxReset` | Turn master effects off |
| `hud` | Show or hide performance HUD |
| `still` | Save program image |
| `record` | Start or stop recording |
| `settings` | Open settings |
| `help` | Show keyboard shortcuts |

## REST API

Scripts on the same computer can send the same commands as JSON. Requests must come from this computer and carry the header `X-Prism-Bridge: 1`, which a web page on another site cannot add.

```sh
curl -X POST http://127.0.0.1:4863/api/command \
  -H 'Content-Type: application/json' -H 'X-Prism-Bridge: 1' \
  -d '{"type":"cue","index":0}'
curl http://127.0.0.1:4863/api/state
```

Command shapes: `{"type":"action","id":"blackout"}`, `{"type":"cue","index":0}` (cue 1), `{"type":"scene","id":"<scene id>"}`, `{"type":"macro","index":0,"value":0.5}`, `{"type":"set","target":"look.dimmer","value":0.8}` (add `"normalized":false` for the control's own units) and `{"type":"text","text":"Hello"}`. `GET /api/state` returns the show, scene, cue, cue names, tempo, dimmer, macros and the remote's scene grid. The studio must be open in a browser tab to act on commands.

## AI assistants (MCP)

`prism_mcp.py` lets an AI assistant that supports the Model Context Protocol, such as Claude Desktop or Claude Code, run the show through the REST API above. It needs only Python and the launcher; nothing is sent anywhere but this computer's studio.

- **Claude Code:** `claude mcp add prism-stage -- python3 /path/to/prism-stage/prism_mcp.py`
- **Claude Desktop and other clients:** add a stdio server whose command is `python3` (on Windows `py`) with the argument `/path/to/prism-stage/prism_mcp.py`.

The assistant can read the show state (scene, cue list, tempo, dimmer, macros and scene ids), take a cue by number, run the remote-safe actions listed above, set any control from the `/prism/set` table, move a macro, load a scene, show a line of text and set the tempo. It cannot open windows, present fullscreen, Learn, or open Settings, for the same reason a remote controller cannot. If the studio is on another port, set `PRISM_URL`, for example `PRISM_URL=http://127.0.0.1:4870/`. The Docker image is web-only and has no REST API, so run the launcher on the workstation.

## Lights (DMX)

Prism Stage sends colour taken from the program picture to DMX lights through an Art-Net or sACN (E1.31) node, or to lights and LED controllers that receive either protocol directly.

1. In **Light fixtures**, choose **Add light** or **Add LED strip**.
2. Set the type, universe and start address to match the fixture's DMX mode. Types are RGB, RGBW (white is taken from the colour), Dimmer + RGB, RGB + dimmer, dimmer only, and LED strips of up to 170 RGB pixels. Change **Colour order** for strips wired GRB and similar.
3. Click the picture to place the selected light; its square is the area it averages. For a strip, click to set one end and Shift-click to set the other. **Sample size** sets the square.
4. **Identify** lights one fixture white for two seconds.
5. In **Lights (DMX)** choose the protocol and address, then turn on **Send to lights**. A blank address broadcasts Art-Net on the local network or uses the standard sACN multicast group.

**Lights master level** scales every fixture except dimmer channels on Dimmer + RGB fixtures, which carry the master instead. **Colour smoothing** slows fast changes. Lights follow blackout, fades, the master look and the flash limiter, because they sample the finished picture. Overlapping addresses are listed under the fixtures. Art-Net universes are sent as entered (nodes often start at 0); sACN universes start at 1.

Lights are sent on the studio's frame clock, so they keep updating while the
studio window is hidden behind a full-screen output (with Settings › Keep
rendering when hidden on). sACN has no universe 0: lights on universe 0 are not
sent over sACN, and the panel says so.

With Wi-Fi and a wired lighting network on the same computer, set **Network
adapter** to this computer's address on the lighting network (the Light
fixtures panel lists the addresses; click one). Art-Net then broadcasts on that
network (2.255.255.255 or 10.255.255.255 for the usual Art-Net ranges, the /24
broadcast otherwise), and sACN multicast goes out of that adapter.

## Projectors (PJ-Link)

Most network projectors support PJ-Link class 1 on port 4352. **Add projector**, enter its IP address and its PJ-Link password if one is set, then use **On**, **Standby**, **Close shutter**, **Open shutter**, **Status**, **Errors** and **Lamp hours**. **Switch input** takes the two-digit PJ-Link input number, for example 31 for HDMI 1 on many models. The **All projectors** buttons act on every projector in the list. Passwords are stored in this browser and included in exported rig files.

## Tempo sync and video sharing

Ableton Link, Pioneer Pro DJ Link, NDI input, and NDI, Spout and Syphon output also run through the launcher. Setup is in [Tempo sync, video sharing and camera effects](integrations.md). Denon DJ sync is not built in.

## Verification

`node --test tests/bridge.test.mjs` starts the launcher and checks the same-origin rules, OSC input, REST commands, the remote PIN and lockout path, Art-Net packets and a password-protected PJ-Link exchange. `node tests/connections-smoke.cjs` (with the launcher running) drives the phone remote in a second browser page, receives Art-Net from a configured fixture and reads a projector's status. Real lighting nodes, projectors, phone browsers and network firewalls need a check at the venue.
