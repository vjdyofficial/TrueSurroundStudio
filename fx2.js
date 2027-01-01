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
const PARAMETRIC_FILTER_TYPES = new Set(['peaking', 'lowshelf', 'highshelf', 'lowpass', 'highpass', 'notch']);
const PARAMETRIC_DEFAULT_BANDS = EQ_BANDS.map(([type, name, frequency]) => ({ type, name, frequency, gain: 0, q: 1 }));
class ParametricEQ {
  constructor(ac, input, output) {
    this.ac = ac; this.input = input; this.output = output;
    this.filters = [];
    this.bands = [];
    this.setBands(PARAMETRIC_DEFAULT_BANDS);
  }
  setBands(bands) {
    this.input.disconnect();
    this.filters.forEach(filter => filter.disconnect());
    this.bands = bands.slice(0, 12).map(band => ({
      type: PARAMETRIC_FILTER_TYPES.has(band.type) ? band.type : 'peaking',
      frequency: Math.max(20, Math.min(20000, Number(band.frequency) || 1000)),
      gain: Math.max(-18, Math.min(18, Number(band.gain) || 0)),
      q: Math.max(0.1, Math.min(10, Number(band.q) || 1))
    }));
    this.filters = this.bands.map(band => {
      const filter = this.ac.createBiquadFilter();
      filter.type = band.type;
      filter.frequency.value = band.frequency;
      filter.gain.value = band.gain;
      filter.Q.value = band.q;
      return filter;
    });
    let node = this.input;
    for (const filter of this.filters) { node.connect(filter); node = filter; }
    node.connect(this.output);
  }
  setBand(index, key, value) {
    const band = this.bands[index], filter = this.filters[index];
    if (!band || !filter) return;
    if (key === 'type') band.type = filter.type = value;
    else if (key === 'frequency') band.frequency = filter.frequency.value = Math.max(20, Math.min(20000, value));
    else if (key === 'gain') band.gain = filter.gain.value = Math.max(-18, Math.min(18, value));
    else if (key === 'q') band.q = filter.Q.value = Math.max(0.1, Math.min(10, value));
  }
  _legacy(index, key, value) {
    if (this.bands[index]) this.setBand(index, key, value);
  }
  f0(v) { this._legacy(0, 'frequency', v); } g0(v) { this._legacy(0, 'gain', v); } q0(v) { this._legacy(0, 'q', v); }
  f1(v) { this._legacy(1, 'frequency', v); } g1(v) { this._legacy(1, 'gain', v); } q1(v) { this._legacy(1, 'q', v); }
  f2(v) { this._legacy(2, 'frequency', v); } g2(v) { this._legacy(2, 'gain', v); } q2(v) { this._legacy(2, 'q', v); }
  f3(v) { this._legacy(3, 'frequency', v); } g3(v) { this._legacy(3, 'gain', v); } q3(v) { this._legacy(3, 'q', v); }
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
Object.assign(FX, {
  StereoWidener: ['StereoSuite', 'StereoWidener', [['setWidth', 'Width', 0, 2, 1, 'x']]],
  StereoImager: ['StereoSuite', 'StereoImager', [['setLowWidth', 'Low width', 0, 2, 1, 'x'], ['setMidWidth', 'Mid width', 0, 2, 1, 'x'], ['setHighWidth', 'High width', 0, 2, 1, 'x']]],
  MidSideEQ: ['StereoSuite', 'MidSideEQ', [['setMidLow', 'Mid low', -18, 18, 0, 'dB'], ['setMidPresence', 'Mid presence', -18, 18, 0, 'dB'], ['setMidHigh', 'Mid high', -18, 18, 0, 'dB'], ['setSideLow', 'Side low', -18, 18, 0, 'dB'], ['setSidePresence', 'Side presence', -18, 18, 0, 'dB'], ['setSideHigh', 'Side high', -18, 18, 0, 'dB']]],
  MidSideCompressor: ['StereoSuite', 'MidSideCompressor', [['setMidThreshold', 'Mid threshold', -60, 0, -18, 'dB'], ['setMidRatio', 'Mid ratio', 1, 20, 4, 'x'], ['setSideThreshold', 'Side threshold', -60, 0, -18, 'dB'], ['setSideRatio', 'Side ratio', 1, 20, 4, 'x'], ['setAttack', 'Attack', 0, 1, 0.003, 's'], ['setRelease', 'Release', 0.01, 1, 0.25, 's']]],
  SideEnhancer: ['StereoSuite', 'SideEnhancer', [['setAmount', 'Enhancement', 0, 1, 0.25, '']]],
  StereoRotator: ['StereoSuite', 'StereoRotator', [['setAngle', 'Rotation', -45, 45, 0, '°']]],
  HaasDelay: ['StereoSuite', 'HaasDelay', [['setDelay', 'Delay', 1, 40, 12, 'ms'], ['setMix', 'Mix', 0, 1, 0.5, '%']]],
  Crossfeed: ['StereoSuite', 'Crossfeed', [['setAmount', 'Crossfeed', 0, 0.5, 0.12, '%']]],
  BinauralPanner: ['StereoSuite', 'BinauralPanner', [['setAzimuth', 'Azimuth', -180, 180, 0, '°'], ['setElevation', 'Elevation', -45, 90, 0, '°'], ['setMix', 'Mix', 0, 1, 1, '%']]],
  PhaseRotator: ['StereoSuite', 'PhaseRotator', [['setFrequency', 'Phase center', 20, 20000, 1000, 'Hz']]],
  StereoCorrelation: ['StereoSuite', 'StereoCorrelation', [['setWidth', 'Width / mono compatibility', 0, 2, 1, 'x']]],
  Tremolo: ['StereoSuite', 'Tremolo', [['setRate', 'Rate', 0.1, 20, 5, 'Hz'], ['setDepth', 'Depth', 0, 1, 0.5, '%']]],
  Vibrato: ['StereoSuite', 'Vibrato', [['setRate', 'Rate', 0.1, 12, 5, 'Hz'], ['setDepth', 'Depth', 0, 10, 3, 'ms'], ['setMix', 'Mix', 0, 1, 0.5, '%']]],
  RingModulator: ['StereoSuite', 'RingModulator', [['setFrequency', 'Carrier', 1, 2000, 440, 'Hz'], ['setMix', 'Mix', 0, 1, 1, '%']]],
  FrequencyShifter: ['StereoSuite', 'FrequencyShifter', [['setFrequency', 'Shift', -2000, 2000, 100, 'Hz'], ['setMix', 'Mix', 0, 1, 1, '%']]],
  RotarySpeaker: ['StereoSuite', 'RotarySpeaker', [['setRate', 'Rotation rate', 0.1, 12, 4, 'Hz'], ['setDepth', 'Depth', 0, 1, 0.8, '%']]],
  AutoPan: ['StereoSuite', 'AutoPan', [['setRate', 'Rate', 0.1, 20, 2, 'Hz'], ['setDepth', 'Depth', 0, 1, 1, '%']]],
  LeslieSimulator: ['StereoSuite', 'LeslieSimulator', [['setLowRate', 'Rotor rate', 0.1, 8, 0.8, 'Hz'], ['setHighRate', 'Horn rate', 0.1, 12, 6, 'Hz'], ['setDepth', 'Depth', 0, 1, 0.8, '%'] ]]
});
const STEREO_FX_TYPES = new Set([
  'StereoWidener', 'StereoImager', 'MidSideEQ', 'MidSideCompressor', 'SideEnhancer',
  'StereoRotator', 'HaasDelay', 'Crossfeed', 'BinauralPanner', 'PhaseRotator',
  'StereoCorrelation', 'Tremolo', 'Vibrato', 'RingModulator', 'FrequencyShifter',
  'RotarySpeaker', 'AutoPan', 'LeslieSimulator'
]);
const FX_LABELS = {
  StereoWidener: 'Stereo Widener',
  StereoImager: 'Stereo Imager',
  MidSideEQ: 'Mid/Side EQ',
  MidSideCompressor: 'Mid/Side Compressor',
  SideEnhancer: 'Side Enhancer',
  StereoRotator: 'Stereo Rotator',
  HaasDelay: 'Haas Delay',
  Crossfeed: 'Crossfeed',
  BinauralPanner: 'Binaural Panner',
  PhaseRotator: 'Phase Rotator',
  StereoCorrelation: 'Stereo Correlation Control',
  Tremolo: 'Tremolo',
  Vibrato: 'Vibrato',
  RingModulator: 'Ring Modulator',
  FrequencyShifter: 'Frequency Shifter',
  RotarySpeaker: 'Rotary Speaker',
  AutoPan: 'Auto-Pan',
  LeslieSimulator: 'Leslie Simulator'
};
