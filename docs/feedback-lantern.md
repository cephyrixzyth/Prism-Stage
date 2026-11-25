# Feedback Lantern

Open **Scene workshop → Open example → Feedback Lantern**. The lower layer emits colored polygon vertices. The upper layer combines the current lower-layer picture with its own previous frame. Select the upper **Feedback Lantern** layer to edit the filter. For another scene, add an **ISF shader** above any moving visual, then choose **Feedback Lantern · lower layers** in **Starting shader**.

| Control | Effect |
| --- | --- |
| Live input gain | Scales the incoming lower-layer image. Set it to zero to watch an existing trail decay without introducing fresh light. |
| Feedback retention | Sets the fraction of the previous frame returned to the loop at every render. At 0.5, an isolated channel falls from 255 to about 128, 64, 32 and 16. A value of 1 preserves intensity, and bright overlapping input can reach the channel ceiling. |
| Feedback rotation | Rotates the return image about the frame center in degrees per rendered frame. It uses aspect-correct coordinates. |
| Feedback zoom | Scales the return image on each frame. Values above 1 send trails toward the edges. Outside the image, the return is black. |
| Input black level | Removes a dark pedestal from the incoming signal before gain. This keeps a near-black projector or source background from accumulating as a bright veil. |
| Clear feedback history | Clears both textures of every persistent pass in the selected draft layer. The workshop redraws the draft immediately, even when paused. Incoming light can seed it again on that redraw. |

The example includes a **Feedback rotation** track in the Motion tab. Edit or remove that track to hold the rotation field at a fixed value. Float controls can be keyframed and audio-modulated. Uniform edits retain the current frame history. Changing shader source, resizing the working surface, rewinding or creating a new player starts a new history. The trail updates per rendered frame, so the evolution speed depends on the playback or export frame rate.

The editable source uses two ISF passes. The first reads the lower-layer texture and transforms a persistent frame texture named `echo`. The second displays the updated texture. The instrument and example are original Prism Stage work. Hydra’s published engine and local framebuffer measurements informed the controls. [Hydra Synth 1.4.0](https://www.npmjs.com/package/hydra-synth/v/1.4.0) · [Publisher’s output implementation](https://github.com/ojack/hydra-synth/blob/c3ba80bd82f096e0ef7a9b7022e72c04162c25c4/src/output.js) · [ISF specification](https://docs.isf.video/ref_index.html)

Run `node tests/feedback-lantern-smoke.cjs` against a running studio to check exact channel decay, live gain, input black level, rotation, zoom and a paused Workshop clear. The test accepts the same `PRISM_URL`, `PRISM_CHROME` and `PRISM_PLAYWRIGHT` overrides as the other browser checks.
