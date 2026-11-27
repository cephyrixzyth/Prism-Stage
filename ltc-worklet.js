// Collects input samples in blocks of 2048 and posts them to the page, where
// ltc.js decodes them. Runs in the AudioWorklet thread.
class LtcTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(2048);
    this.fill = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.block[this.fill++] = channel[i];
        if (this.fill === this.block.length) {
          this.port.postMessage(this.block.slice());
          this.fill = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('prism-ltc-tap', LtcTap);
