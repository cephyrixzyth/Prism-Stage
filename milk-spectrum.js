// Windowed radix-2 spectrum with 64 linear-frequency bands for fragment shaders.
// The 256-sample aperture is short enough for live onset-modulated effects.
export function createShaderSpectrum() {
  const n = 256,
    real = new Float32Array(n),
    imag = new Float32Array(n),
    bins = new Float32Array(64);
  const hann = Float32Array.from(
    { length: n },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)),
  );
  const rev = Uint8Array.from({ length: n }, (_, i) => {
    let r = 0;
    for (let b = 0; b < 8; b++) {
      r = (r << 1) | (i & 1);
      i >>= 1;
    }
    return r;
  });
  return (data) => {
    imag.fill(0);
    for (let i = 0; i < n; i++) real[rev[i]] = (((data[i] ?? 128) - 128) / 128) * hann[i];
    for (let span = 2; span <= n; span *= 2) {
      const half = span / 2;
      for (let j = 0; j < half; j++) {
        const theta = (-2 * Math.PI * j) / span,
          co = Math.cos(theta),
          si = Math.sin(theta);
        for (let k = j; k < n; k += span) {
          const next = k + half,
            r = real[next] * co - imag[next] * si,
            p = real[next] * si + imag[next] * co;
          real[next] = real[k] - r;
          imag[next] = imag[k] - p;
          real[k] += r;
          imag[k] += p;
        }
      }
    }
    for (let i = 0; i < 64; i++) {
      const b = i * 2;
      bins[i] = Math.min(
        1,
        (4 / n) * Math.max(Math.hypot(real[b], imag[b]), Math.hypot(real[b + 1], imag[b + 1])),
      );
    }
    return bins;
  };
}
