# Scene workshop

A composition contains up to twelve layers. Each has its own visual engine, settings and timeline. The workshop has a draft monitor. Your running stage, cue sequence and projector windows continue showing the program while you edit.

## Build a moving flame and ring composition

1. Choose **Open example** and **Gilded Current**. The lower layer is a flame with its own gradient and camera rotation track. The upper layer draws a propagating hexagonal contour whose spacing responds to bass.
2. Select **Copper silk**, open **Engine**, choose a transform and drag its triangle. The origin moves the transform. The other handles change its basis. Adjust a variation or add another. Expand the gradient controls to change the light in the image.
3. Select **Echo contours**. Change its vertex weights to favor three sides. Set the propagation direction inward. The visible rings carry successive emitter states through the picture. The brightness and motion of the flame remain independently editable.
4. In **Compositing**, set the contour layer to Screen and adjust opacity. Use the arrows in **Layers** to move it behind the flame, or the checkbox to audition the flame alone. Duplicate a layer to try a change. Undo and Redo also cover edits in the engine panels.
5. In **Animation**, select **Ring spacing**. Click a key in the list to move to it, or enter a time and value and choose **Set keyframe**. Change the outgoing curve on the first key to see how the spacing approaches the next key. Set **Bass** and a positive depth to add modulation around the curve.
6. Use **Save to library** to add a copy while the show continues. **Take live** sends the draft to the program through the current crossfade. Taking a saved draft updates that scene ID, including cues that refer to it. **Edit live scene** reopens an authored scene, puts a classic source into its native lab, or wraps a gallery scene in an editable layer.

## Build a scene from scratch

Choose an engine next to **Add layer** and click **New** to start with that engine. **Add layer** adds it over the current stack using Screen by default. Choose Normal for opaque imagery or an ISF filter that fully replaces the image below it. Each engine supplies a different editor and set of numeric animation targets. The layer's rotation, position, size and opacity can be animated across engines. Guide travel and stamp size become visible in the image when the guide is enabled in Compositing.

## Animate parameters

Each parameter supports up to 120 keys. Time is measured in seconds from the start of the composition. Smooth uses smoothstep, Hold keeps the first key's value until the next, and Cubic Bézier uses the two editable normalized control points. The curve applies to the segment leaving the key. Clicking the graph sets a key at that time and value. Drag the playhead to audition a frame. A feedback loop or simulation carries prior frames, so scrubbing its live preview can differ from rendering the interval from its start.

Each track also takes a bass, mid, treble or overall level signal. Depth is a fraction of the parameter's full range. A negative depth moves in the opposite direction. The result stays within the parameter's supported range. Changing the composition duration rescales its key times proportionally. Set Loop for continuous movement, or Hold last frame for a cue with a fixed ending.

## Frame a projection

**Composition aspect** under Compositing defaults to Follow show output. Selecting a portrait or panoramic master on the stage changes the workshop's frame and the nominal shape of each engine. Lock a composition to 16:9, 32:9, 9:16, 4:3 or square when the design must keep its shape between shows. A differently shaped master centers the locked image with black margins. Projector crops, warp and color settings apply downstream to the completed master.

**Glass Observatory** uses a Mandelbox and an animated guide of vector sprites. Select Orbiting flecks and open Compositing to drag the guide. **Afterimage Relay** places a feedback shader above two audio-reactive MilkDrop decks. Adjust the deck crossfader under Engine, or select Luminous wake to edit the second layer's persistent shader pass.

## Capture and hand off

**Snapshot preview** captures the exact draft pixels visible in the workshop, including live sources. **Render PNG** renders an independent still at the selected long edge. History-dependent layers are warmed from the composition start at 24 frames per second. An active microphone or playing audio file supplies its current signal, so a re-render does not replay a past live performance. For a dense flame print or a path-traced 3D image, use the dedicated still controls inside the engine.

**Animation render queue** snapshots the model at submission. Choose a long edge, frame rate and time range. Each job warms prior simulation frames with silent input and renders PNGs at fixed time steps. For video layers it awaits decoding at the requested time. Download the ZIP from the finished row. Jobs can be cancelled and removed. Each job accepts up to 3,600 frames or 256 MiB of encoded PNGs. Finish downloads before closing the studio.

**Program recording** on Live stage records the clean mixed master at its current dimensions with up to 30 frames per second. Start it, perform, then choose **Stop and save**. It includes cue transitions and blackout. Select a local track or microphone before checking **Include selected audio input**. The browser chooses the available WebM or MP4 encoder. For the timed response to live microphones or cameras use this recording workflow. The offline queue needs saved media for its input.

**Export artwork** writes a portable native composition. **Export show** includes the scene library, sources, cue timings, master format, output crops and projector calibration. Keep original video clips with the show and relink them on a new machine. The workspace and its draft are saved separately to this browser when storage is available. Export before moving machines or clearing site data.

The supplied **Twin Arch** example is a three-cue show with a Dual HD master and two projector crops with 12% overlap. Download the example, then choose Open show. In Projection, calibrate each output for the installation. [Download Twin Arch](../examples/twin-arch.prism.json)

## Render a music video

Open **Animation render queue**, choose **Choose song…** and pick an audio file. Set the long edge and frame rate. **From** and **To** count seconds into the song; leave **To** empty for the whole song. **Queue music video** renders each frame at a fixed time while the song is analysed at that same instant, using the analysis settings from *Settings › Audio analysis*. Feedback and simulations evolve from the start of the song, even when the range starts later. The result is a WebM file with VP9 (or VP8) video and Opus sound, up to 15 minutes long. It needs a browser with WebCodecs encoding, such as Chrome or Edge.
