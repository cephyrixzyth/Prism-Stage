# Media and sprite layers

Choose **Media & sprites** for a workshop layer. The default source is an editable vector star. The layer produces RGBA pixels, which allows sprites, keyed video and transparent images to reveal layers below them. The reference for sprites and webcam imagery is the MilkDrop 3 creator’s feature description. Prism Stage stores this authoring model in a native composition. [MilkDrop 3](https://github.com/milkdrop2077/MilkDrop3)

## Vector and text

Choose a starter sprite, drag a vertex, or select a vertex and use the arrow keys in the drawing pad. **Insert vertex** adds a handle between the selection and its successor. **Remove vertex** deletes the selection. The editor supports three through 32 vertices. Edit fill color, stroke color and stroke width in Ink.

A text sprite accepts multiple lines and up to 256 characters. Choose its typeface, font weight, fill and outline. Exact glyph shapes depend on the fonts installed on the playback computer. Both sprite types can rotate at a set rate or respond to workshop keyframes and audio modulation through their media size, angle and alpha controls.

## Images

Choose a local raster image. The browser decodes the first image frame and downsizes it to at most 1,600 pixels along its longest side. It encodes an alpha-preserving WebP or PNG and reduces the dimensions further when needed to stay within 256 KiB. The artwork contains this encoded image, so it travels with a saved show. Source image files stay on the importing computer.

## Video

Choose a self-contained MP4, WebM, Ogg or AVI file using a codec supported by the playback browser. Prism Stage checks that it can decode the video, computes a content fingerprint and saves the file into the current studio origin's IndexedDB. The artwork stores the fingerprint, filename, dimensions, duration and size. Only video frames enter the layer. Select a separate audio input on the stage for audio-reactive animation.

- Set **Clip in** and **Clip out** in seconds. An out point of zero uses the file end. With looping enabled, time wraps inside this interval. With looping disabled, the layer holds the last frame in the interval. Clip speed scales the time inside this layer independently of the show clock.
- **Contain** preserves the image aspect ratio with transparent margins. **Cover** fills the output and crops overflow. **Stretch** maps the source directly to the output dimensions. Media size, mirror and rotation apply after choosing this fit.
- On another computer, browser profile or local studio port, open the layer and use **Relink original file**. Its fingerprint must match the saved reference. Use **Choose or replace clip** to change the design to a different file. Clearing browser site storage removes the local clips. Keep the source videos with the installation handoff.
- Live playback draws the latest decoded frame and requests frames for the advancing studio clock. Offline sequences await the browser’s seek before composing each frame. Browser codec support, frame timestamps and decoding throughput determine available timing precision.

The fingerprint hashes each ordered four-mebibyte chunk using SHA-256 and hashes the version marker, total file length and concatenated chunk digests. Matching a file is independent of its name or modification date. Video data stays outside the show JSON.

## Animated GIFs and image sequences

Choose **Animated GIF or image sequence** in the video controls.

- One animated GIF, WebP or PNG keeps its own frame timing.
- Several stills chosen together play in name order, so `frame2.png` comes before `frame10.png`, at **Stills per second**.

Prism Stage converts the frames into a WebM clip with WebCodecs and stores it like any other clip, so trim, loop, speed, fit and offline rendering all work. Transparent areas become black; use a Screen or Add blend, or the chroma key, to drop them. Images larger than 1920 pixels are scaled down, and a sequence can have up to 3,000 frames. **Download converted clip** saves the WebM; keep it with the installation handoff, because converting the same files again in another browser may not give a byte-identical clip for **Relink original file**. Conversion needs Chrome or Edge.

## Camera

Choose **Live camera**, then **Enable camera**. The browser requests video access to its default camera. Opening a show or creating a camera layer does not request permission. **Stop camera** stops the active video tracks for this studio. Removing the final owning player and camera editor also stops the tracks. Camera access ends when the studio page closes.

Camera permission belongs to this browser session and device. Run the studio on localhost or HTTPS. If the operating system or browser denies the request, the editor displays the access error. Live shows can use the device as an input. For a repeatable offline export, use a saved clip or disable the camera layer. [Browser camera capture](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

## Chroma key and alpha

Choose the key color and enable the key. Tolerance controls which chroma differences become transparent and edge softness controls the transition to the original alpha. The algorithm compares the two chroma components of the source pixel to the chosen key color and multiplies the result by its existing alpha. Media alpha multiplies the whole layer. The live chroma pass uses up to about 460,800 pixels and scales the result to the layer surface. Use a venue test to judge edge detail at your projector resolution.

## Verification

Run the local studio, then run `node tests/media-smoke.cjs` with Playwright and Chromium available. Optional environment variables are `PRISM_URL`, `PRISM_PLAYWRIGHT` and `PRISM_CHROME`. The test uses a generated three-color video in `tests/fixtures/media-rgb.webm` and a synthetic RGBA image. It samples decoded and keyed pixels, seeks forward and backward, reads the pixels of PNG frames exported by the studio’s sequence renderer, exercises trim and looping, reopens local storage, relinks a missing file and checks the permission-denied and granted fake-camera paths. The test uses an isolated browser profile.
