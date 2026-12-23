// Keep only a short, unprocessed vocal excerpt in RAM for optional local inference.
class VocalSample extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = 3 * sampleRate;
    this.enabled = false;
    this.port.onmessage = event => { this.enabled = event.data; };
    this.block = new Float32Array(4096);
    this.pos = 0;
  }
  process(inputs) {
    const data = inputs[0]?.[0];
    if (!this.enabled || !data) return true;
    if (!this.started && !data.some(x => Math.abs(x) > .025)) return true;
    this.started = true;
    this.block.set(data, this.pos);
    this.pos += data.length;
    this.left -= data.length;
    if (this.pos === this.block.length || this.left <= 0) {
      this.port.postMessage(this.block.slice(0, this.pos));
      this.pos = 0;
    }
    return this.left > 0;
  }
}
registerProcessor('duet-vocal', VocalSample);
