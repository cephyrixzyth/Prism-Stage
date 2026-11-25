import type { AudioBusFrame } from "@zonefire/core";

export interface AudioAnalyzerOptions {
  fftSize?: number;
  bandCount?: number;
  smoothing?: number;
}

export interface AudioAnalyzer {
  connectSource(source: AudioNode): void;
  getFrame(): AudioBusFrame;
  dispose(): void;
}

/** Browser Web Audio analyzer — mic/file sources connect upstream. */
export function createAudioAnalyzer(
  context: AudioContext,
  options: AudioAnalyzerOptions = {},
): AudioAnalyzer {
  const fftSize = options.fftSize ?? 2048;
  const bandCount = options.bandCount ?? 16;
  const smoothing = options.smoothing ?? 0.8;

  const analyser = context.createAnalyser();
  analyser.fftSize = fftSize;
  analyser.smoothingTimeConstant = smoothing;

  const freqData = new Uint8Array(analyser.frequencyBinCount);
  let lastEnergy = 0;
  let beat = 0;
  let onset = 0;

  return {
    connectSource(source: AudioNode) {
      source.connect(analyser);
    },
    getFrame(): AudioBusFrame {
      analyser.getByteFrequencyData(freqData);

      let sum = 0;
      const bands: number[] = [];
      const binSize = Math.floor(freqData.length / bandCount);

      for (let b = 0; b < bandCount; b += 1) {
        let bandSum = 0;
        const start = b * binSize;
        for (let i = start; i < start + binSize; i += 1) {
          bandSum += freqData[i] / 255;
        }
        const avg = bandSum / binSize;
        bands.push(avg);
        sum += avg;
      }

      const rms = sum / bandCount;
      const delta = Math.max(0, rms - lastEnergy);
      onset = delta > 0.08 ? 1 : onset * 0.92;
      beat = delta > 0.15 ? 1 : beat * 0.85;
      lastEnergy = rms * 0.9 + lastEnergy * 0.1;

      return {
        timestampMs: context.currentTime * 1000,
        rms,
        bands,
        beat,
        onset,
      };
    },
    dispose() {
      analyser.disconnect();
    },
  };
}
