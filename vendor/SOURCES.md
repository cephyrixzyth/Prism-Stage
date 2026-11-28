# Bundled playback libraries

The runtime uses the published browser distributions. Both are loaded from the local app.

| Local file | Upstream | Published distribution |
| --- | --- | --- |
| butterchurn-2.6.7.min.js | [Butterchurn](https://github.com/jberg/butterchurn) | [npm 2.6.7 browser build](https://cdn.jsdelivr.net/npm/butterchurn@2.6.7/lib/butterchurn.min.js) |
| milkdrop-preset-converter-0.1.2.min.js | [MilkDrop Preset Converter](https://github.com/jberg/milkdrop-preset-converter) | [npm 0.1.2 browser build](https://cdn.jsdelivr.net/npm/milkdrop-preset-converter@0.1.2/dist/milkdrop-preset-converter.min.js) |

| mediapipe/vision_bundle.mjs, mediapipe/vision_wasm_internal.js, mediapipe/vision_wasm_internal.wasm | [MediaPipe](https://github.com/google-ai-edge/mediapipe) Tasks Vision | npm @mediapipe/tasks-vision 0.10.21 (source map comment removed; the no-SIMD build is not shipped) |
| mediapipe/selfie_segmenter.tflite | MediaPipe Selfie Segmenter (square, float16) | storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/ |
| mediapipe/pose_landmarker_lite.task | MediaPipe Pose Landmarker (lite, float16) | storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/ |

The original MIT license notices accompany each library. MediaPipe and its models are published by Google under the Apache License 2.0 (see `mediapipe/LICENSE`). They run on this computer only: camera frames are never uploaded. Prism Stage converts the original .milk source on import. Shows store that source so a saved file can be opened and edited locally.
