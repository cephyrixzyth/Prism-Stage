# Shaders and reaction diffusion

## Author a shader

Create an **ISF shader** layer. The Feedback ink starter renders a luminous curve into a named persistent buffer and samples the prior frame to make its trail. The Kaleidoscope starter uses the composed image from lower visible layers. For the filter, add a scene underneath, choose Normal blending on the shader layer, and change the fold count.

The source editor accepts a JSON metadata comment followed by the fragment body. Apply the source to compile both metadata and GLSL. The editor builds controls for declared numeric, Boolean, point and color inputs. Float inputs also appear in the workshop timeline. An invalid program shows its compiler diagnostic in the draft monitor. A working show remains live during editing.

The WebGL 2 renderer supports five full-resolution passes, including the final output pass, up to 24 inputs, and up to twelve sampled textures. A named TARGET creates a pair of RGBA8 textures. PERSISTENT retains the prior frame. Later passes see the output of completed passes in the current frame. Non-persistent targets clear on the next frame. The live shader buffer is bounded to approximately 1280 × 720 pixels. Offline stills and frame sequences evaluate the shader at the requested composition size.

The supported ISF inputs are float, long, bool, color, point2D, one lower-stack image, audio and audioFFT. Audio inputs read from the stage's selected signal. The shader receives TIME, TIMEDELTA, FRAMEINDEX, PASSINDEX, RENDERSIZE, DATE and isf_FragNormCoord. The studio also supplies prismAudio (bass, mid, treble, level) and prismControls (intensity, scale, motion, hue). Use IMG_NORM_PIXEL, IMG_THIS_NORM_PIXEL, IMG_PIXEL or IMG_SIZE for texture reads. Per-pass size expressions, floating-point targets, imported external textures and alternate vertex shaders fall outside this implementation. [ISF specification](https://docs.isf.video/ref_json)

## Evolve a reaction-diffusion surface

Select **Reaction diffusion**. Two concentrations evolve on a regular grid using a nine-point Laplacian. The **feed** and **kill** rates control replenishment and removal. The two diffusion coefficients control how quickly each chemical spreads to its neighbors. Pick a recipe, change one coefficient, then watch several seconds of evolution.

Click the seed canvas to add discs of the second chemical. Adjust the brush size before placing a large cluster or a line of small seeds. The random seed also determines reproducible initial placements. Wrap boundaries connect opposite edges. Sealed boundaries use adjacent boundary values. Grid size changes both detail and simulation workload.

Use Density to inspect the concentration, Contours to reveal repeating bands, and Relief to highlight gradients. Set the low, middle and high colors. Key the feed or kill rate over several seconds to move between regimes, or map audio to contrast. Use the offline render queue to evolve the grid from its initial conditions for a reproducible silent clip. [Pearson's reaction-diffusion study](https://doi.org/10.1126/science.261.5118.189)
