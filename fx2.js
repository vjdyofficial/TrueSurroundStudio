// Saturate, Distortion, Stereo Imager, Parametric EQ (native nodes, no added latency) and Noise Reduction
const shaper = (ac, curveOf) => {
  const n = ac.createWaveShaper(), curve = new Float32Array(2048);
  n.curve = curve;
  n.set = amount => { for (let i = 0; i < 2048; i++) curve[i] = curveOf(i / 1023.5 - 1, amount); n.curve = curve; };
  return n;
};
class Drive { // shared dry / wet shaper with a tone filter
  constructor(ac, input, output, curveOf, start) {
    this.shape = shaper(ac, curveOf); this.tone = ac.createBiquadFilter(); this.tone.frequency.value = 20000;
    this.dry = ac.createGain(); this.wet = ac.createGain(); this.dry.gain.value = 0;
    input.connect(this.dry).connect(output);
    input.connect(this.shape).connect(this.tone).connect(this.wet).connect(output);
    this.shape.set(start);
  }
  setDrive(v) { this.shape.set(v); }
  setTone(v) { this.tone.frequency.value = v; }
  setMix(v) { this.wet.gain.value = v; this.dry.gain.value = 1 - v; }
}
class Saturate extends Drive {
  constructor(ac, i, o) { super(ac, i, o, (x, d) => Math.tanh((1 + d * 5) * x) / Math.tanh(1 + d * 5), 0.3); }
}
class Distortion extends Drive {
  constructor(ac, i, o) { super(ac, i, o, (x, d) => Math.max(-0.8, Math.min(0.8, x * (1 + d * 40))), 0.3); }
}
class StereoImager { // mid/side width on each left/right pair; C and LFE pass through
  constructor(ac, input, output) {
    const wide = input.channelCount === 8, split = ac.createChannelSplitter(8), merge = ac.createChannelMerger(wide ? 8 : 2);
    input.connect(split);
    this.same = []; this.cross = [];
    for (const [l, r] of wide ? [[0, 1], [4, 5], [6, 7]] : [[0, 1]])
      for (const [from, to, list] of [[l, l, this.same], [r, r, this.same], [r, l, this.cross], [l, r, this.cross]]) {
        const g = ac.createGain(); split.connect(g, from); g.connect(merge, 0, to); list.push(g);
      }
    if (wide) for (const c of [2, 3]) split.connect(merge, c, c);
    merge.connect(output);
    this.setWidth(1);
  }
  setWidth(w) { this.same.forEach(g => g.gain.value = (1 + w) / 2); this.cross.forEach(g => g.gain.value = (1 - w) / 2); }
}
const EQ_BANDS = [['lowshelf', 'Low', 100], ['peaking', 'Low mid', 400], ['peaking', 'High mid', 2500], ['highshelf', 'High', 8000]];
class ParametricEQ {
  constructor(ac, input, output) {
    let node = input;
    this.bands = EQ_BANDS.map(([type, name, f]) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; node.connect(b); node = b; return b; });
    node.connect(output);
    this.bands.forEach((b, i) => { this['f' + i] = v => b.frequency.value = v; this['g' + i] = v => b.gain.value = v; this['q' + i] = v => b.Q.value = v; });
  }
}
class Resampler { // high-frequency harmonic exciter that fills the blank upper band
  constructor(ac, input, output) {
    this.dry = ac.createGain();
    this.wet = ac.createGain();
    this.split = ac.createBiquadFilter();
    this.split.type = 'highpass';
    this.split.frequency.value = 4000;
    this.split.Q.value = 0.707;
    this.exciter = shaper(ac, (x, d) => {
      const k = 1 + d * 8;
      return Math.tanh(k * x) / Math.tanh(k);
    });
    this.exciter.set(0.5);
    this.clean = ac.createBiquadFilter();
    this.clean.type = 'highpass';
    this.clean.frequency.value = 6000;
    this.clean.Q.value = 0.707;
    this.air = ac.createBiquadFilter();
    this.air.type = 'highshelf';
    this.air.frequency.value = 10000;
    this.air.gain.value = 3;

    input.connect(this.dry).connect(output);
    input.connect(this.split).connect(this.exciter).connect(this.clean).connect(this.air).connect(this.wet).connect(output);
    this.setMix(0.35);
  }
  setCutoff(v) { this.split.frequency.value = v; this.clean.frequency.value = Math.min(20000, v * 1.5); }
  setDrive(v) { this.exciter.set(v); }
  setAir(v) { this.air.gain.value = v; }
  setMix(v) { this.wet.gain.value = v; this.dry.gain.value = 1; }
}
Object.assign(classes, { Saturate, Distortion, StereoImager, ParametricEQ, Resampler });
Object.assign(FX, {
  NoiseReduction: ['NoiseReduction', 'NoiseReduction', [['setGate', 'Gate', 0, 50, 25, ''], ['setDenoiser', 'Denoiser', 0, 50, 25, '']]],
  Saturate: ['', 'Saturate', [['setDrive', 'Drive', 0, 1, 0.3, '%'], ['setTone', 'Tone', 500, 20000, 20000, 'Hz'], ['setMix', 'Mix', 0, 1, 1, '%']]],
  Distortion: ['', 'Distortion', [['setDrive', 'Drive', 0, 1, 0.3, '%'], ['setTone', 'Tone', 500, 20000, 20000, 'Hz'], ['setMix', 'Mix', 0, 1, 1, '%']]],
  StereoImager: ['', 'StereoImager', [['setWidth', 'Width', 0, 2, 1, '%']]],
  Resampler: ['', 'Resampler', [['setCutoff', 'Cutoff', 1500, 12000, 4000, 'Hz'], ['setDrive', 'Drive', 0, 1, 0.5, '%'], ['setAir', 'Air boost', 0, 12, 3, 'dB'], ['setMix', 'Mix', 0, 1, 0.35, '%']]],
  ParametricEQ: ['', 'ParametricEQ', EQ_BANDS.flatMap(([type, name, f], i) => [['f' + i, name + ' frequency', 20, 20000, f, 'Hz'], ['g' + i, name + ' gain', -18, 18, 0, 'dB'],
    ...(type === 'peaking' ? [['q' + i, name + ' Q', 0.1, 10, 1, '']] : [])])]
});
