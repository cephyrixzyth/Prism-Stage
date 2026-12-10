# Running a cue list

Rehearse two looks on a single scene. In Live stage choose a preset, adjust its hue and intensity, then choose **Add current scene** in Cue list. Return to the stage, change the look and add it again. Each entry remembers its scene and the four live controls independently. To update an existing entry, press its pencil button, **Capture current live look into cue**. Its position and duration stay the same.

Download [Lantern Rehearsal](../examples/lantern-rehearsal.prism.json) and choose **Open show** to try a four-cue, one-projector setup. The first two rows recall different looks from Orbital Loom. The third introduces Feedback Lantern and the fourth takes a factory fern. Hold Band entrance, then take the refrain on a gesture.

## Conduct a performance

Click the scene name in a cue row to give that look a performance name such as **House open** or **Encore**. The row shows its saved intensity, scale, motion and hue. Named looks also display the source scene. Capturing a new look keeps the cue name.

- **Run sequence** starts playback. **Go** advances using the selected crossfade. **Cut next** takes the next cue immediately and preserves the crossfade for the following take.
- **Hold cue** freezes the remaining cue time. The image, audio analysis and projection keep running. Take another cue while held to begin with its full hold time. **Resume timer** continues the current countdown.
- **Back** revisits the previous take. Press **Go** after Back to retrace the same sequence. The transport remembers the last 256 takes within the run. Stopping, choosing a new starting row, changing order or reordering/deleting a row starts a fresh history.
- Choose **Shuffle without repeats** to visit every row once per cycle. The first take of a new cycle also differs from the final take of the preceding one when the list has multiple entries. Each row counts separately, so you can deliberately include two looks from one scene.
- The saved show remembers the cue order mode, row order, each row's look and duration, and the crossfade. Opening it returns the transport to stopped. Shows saved before the playback-order control open in cue-list order.

For a dance performance, hold a cue during an improvised passage. Cut to the next look on the dancer’s gesture, then resume the timer for the timed section. On a mapped set, the output calibration stays with the virtual outputs throughout the sequence. [Projection calibration](projection-calibration.md)

## Undo cue list changes

**Undo** and **Redo** beside *Add current scene* step back and forward through the last 50 cue list changes: adding, removing, reordering, renaming, hold times, cue timing and transitions, and captured looks. On the Cue list page, **Ctrl+Z** (Cmd+Z on a Mac) undoes and **Ctrl+Shift+Z** or **Ctrl+Y** redoes. Inside a text box those keys undo your typing instead. Undo stops a running sequence, like any other change to the list. Opening a show starts a fresh history.

## Work on the timeline

The timeline above the cue rows draws each cue as a block as wide as its hold. The red line is the running position.

- Click inside a cue to jump to that moment. The sequence starts if it was stopped.
- Double-click a cue to take it from the beginning. With the timeline focused, the left and right arrow keys take the previous or next cue.
- Drag a cue's right edge to change its hold in whole seconds.
- **Line up with a song** draws an audio file's waveform under the cues so you can match holds to the music. The song is only drawn: choose it as the stage's audio input to hear it. **Zoom** sets the pixels per second.

## Locate a cue by show time

Open **Show clock** on the Cue list. Enter **Elapsed seconds** and click **Locate cue**. For a list with 20-second holds, 24.5 seconds takes the second cue at 4.5 seconds into its hold. Locations follow the displayed cue order. Entering a time beyond the final hold keeps the current cue.

To follow a DAW or other show controller, connect its MIDI input in **Live stage → MIDI controller**. Set **Show start timecode** to the address of the first cue, such as **01:00:00:00**, then enable **Follow MIDI timecode**. The show file saves the start address. The operator arms the input again after reopening a show.

The receiver reads forward and reverse MIDI quarter-frame sequences at 24, 25, 29.97 drop-frame and 30 fps. It compensates for the two frames used to transmit an address and follows cuts or relocates across midnight. Each valid address chooses the cue, updates its remaining time and locates the deck playhead. A stateful simulation keeps its own evolving particle or feedback history. If timecode stops, the cue timer holds its position while the artwork continues. **Go**, **Cut next**, a manual take or **Locate cue** returns control to the operator.

A DAW can send quarter frames through a virtual MIDI input on the same computer. This workflow uses standard MIDI input messages. Audio LTC and MIDI full-frame SysEx require conversion to running MTC quarter frames.
