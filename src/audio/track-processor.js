class TrackProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "gain", defaultValue: 1, minValue: 0, maxValue: 4, automationRate: "k-rate" },
      { name: "pan", defaultValue: 0, minValue: -1, maxValue: 1, automationRate: "k-rate" }
    ];
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !output) return true;

    const gain = parameters.gain;
    const pan = parameters.pan;
    const g = gain.length ? gain[0] : 1;
    const p = pan.length ? pan[0] : 0;
    const left = Math.cos((p + 1) * Math.PI / 4) * g;
    const right = Math.sin((p + 1) * Math.PI / 4) * g;

    for (let channel = 0; channel < output.length; channel++) {
      const src = input[Math.min(channel, input.length - 1)];
      const dst = output[channel];
      if (!src) { dst.fill(0); continue; }
      const multiplier = output.length === 2 ? (channel === 0 ? left : right) : g;
      for (let i = 0; i < dst.length; i++) dst[i] = src[i] * multiplier;
    }
    return true;
  }
}

registerProcessor("track-processor", TrackProcessor);
