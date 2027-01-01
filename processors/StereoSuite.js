function routePairs(ac, input, output, build) {
  const channels = input.channelCount === 8 ? 8 : 2;
  const split = ac.createChannelSplitter(8);
  const merge = ac.createChannelMerger(channels);
  input.connect(split);
  const pairs = channels === 8 ? [[0, 1], [4, 5], [6, 7]] : [[0, 1]];
  pairs.forEach(([left, right]) => build(split, merge, left, right));
  if (channels === 8) for (const channel of [2, 3]) split.connect(merge, channel, channel);
  merge.connect(output);
  return pairs;
}

function midSide(ac, split, left, right) {
  const mid = ac.createGain(), side = ac.createGain();
  const midL = ac.createGain(), midR = ac.createGain();
  const sideL = ac.createGain(), sideR = ac.createGain();
  midL.gain.value = midR.gain.value = sideL.gain.value = 0.5;
  sideR.gain.value = -0.5;
  split.connect(midL, left); split.connect(midR, right);
  split.connect(sideL, left); split.connect(sideR, right);
  midL.connect(mid); midR.connect(mid);
  sideL.connect(side); sideR.connect(side);
  return { mid, side };
}

function decodeMidSide(ac, merge, left, right, mid, side) {
  const ml = ac.createGain(), mr = ac.createGain();
  const sl = ac.createGain(), sr = ac.createGain();
  sr.gain.value = -1;
  mid.connect(ml); mid.connect(mr);
  side.connect(sl); side.connect(sr);
  ml.connect(merge, 0, left); sl.connect(merge, 0, left);
  mr.connect(merge, 0, right); sr.connect(merge, 0, right);
}

function matrixWidth(ac, split, merge, left, right) {
  const taps = [ac.createGain(), ac.createGain(), ac.createGain(), ac.createGain()];
  split.connect(taps[0], left); split.connect(taps[1], right);
  split.connect(taps[2], right); split.connect(taps[3], left);
  taps[0].connect(merge, 0, left); taps[1].connect(merge, 0, right);
  taps[2].connect(merge, 0, left); taps[3].connect(merge, 0, right);
  return { same: [taps[0], taps[1]], cross: [taps[2], taps[3]], set(width) {
    const same = (1 + width) / 2, cross = (1 - width) / 2;
    this.same.forEach(g => g.gain.value = same);
    this.cross.forEach(g => g.gain.value = cross);
  }};
}

class StereoWidener {
  constructor(ac, input, output) {
    this.widths = [];
    routePairs(ac, input, output, (split, merge, left, right) => this.widths.push(matrixWidth(ac, split, merge, left, right)));
    this.setWidth(1);
  }
  setWidth(value) { this.widths.forEach(width => width.set(Math.max(0, Math.min(2, value)))); }
}

class StereoImager {
  constructor(ac, input, output) {
    this.bands = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      const filters = [[], []];
      for (const channel of [left, right]) {
        const low = ac.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 250;
        const midHigh = ac.createBiquadFilter(); midHigh.type = 'highpass'; midHigh.frequency.value = 250;
        const midLow = ac.createBiquadFilter(); midLow.type = 'lowpass'; midLow.frequency.value = 4000;
        const high = ac.createBiquadFilter(); high.type = 'highpass'; high.frequency.value = 4000;
        split.connect(low, channel);
        split.connect(midHigh, channel); midHigh.connect(midLow);
        split.connect(high, channel);
        filters[0].push(low); filters[1].push(midLow); filters[2] ||= []; filters[2].push(high);
      }
      const widths = filters.map((band, index) => {
        const [l, r] = band, sums = [ac.createGain(), ac.createGain(), ac.createGain(), ac.createGain()];
        l.connect(sums[0]); r.connect(sums[1]); r.connect(sums[2]); l.connect(sums[3]);
        sums[0].connect(merge, 0, left); sums[1].connect(merge, 0, right);
        sums[2].connect(merge, 0, left); sums[3].connect(merge, 0, right);
        const control = { same: [sums[0], sums[1]], cross: [sums[2], sums[3]], set(value) {
          this.same.forEach(g => g.gain.value = (1 + value) / 2);
          this.cross.forEach(g => g.gain.value = (1 - value) / 2);
        }};
        control.set(1);
        return control;
      });
      this.bands.push(widths);
    });
  }
  setLowWidth(v) { this.bands.forEach(b => b[0].set(v)); }
  setMidWidth(v) { this.bands.forEach(b => b[1].set(v)); }
  setHighWidth(v) { this.bands.forEach(b => b[2].set(v)); }
}

class MidSideEQ {
  constructor(ac, input, output) {
    this.eq = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      const ms = midSide(ac, split, left, right);
      const makeEq = source => {
        let node = source;
        const bands = [['lowshelf', 160], ['peaking', 1200], ['highshelf', 8000]].map(([type, frequency]) => {
          const filter = ac.createBiquadFilter();
          filter.type = type; filter.frequency.value = frequency; filter.gain.value = 0;
          node.connect(filter); node = filter; return filter;
        });
        return bands;
      };
      const mid = makeEq(ms.mid), side = makeEq(ms.side);
      decodeMidSide(ac, merge, left, right, mid[2], side[2]);
      this.eq.push({ mid, side });
    });
  }
  _gain(which, band, value) { this.eq.forEach(pair => pair[which][band].gain.value = value); }
  setMidLow(v) { this._gain('mid', 0, v); }
  setMidPresence(v) { this._gain('mid', 1, v); }
  setMidHigh(v) { this._gain('mid', 2, v); }
  setSideLow(v) { this._gain('side', 0, v); }
  setSidePresence(v) { this._gain('side', 1, v); }
  setSideHigh(v) { this._gain('side', 2, v); }
}

class MidSideCompressor {
  constructor(ac, input, output) {
    this.compressors = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      const ms = midSide(ac, split, left, right);
      const mid = ac.createDynamicsCompressor(), side = ac.createDynamicsCompressor();
      mid.threshold.value = side.threshold.value = -18;
      mid.ratio.value = side.ratio.value = 4;
      ms.mid.connect(mid); ms.side.connect(side);
      decodeMidSide(ac, merge, left, right, mid, side);
      this.compressors.push({ mid, side });
    });
  }
  _set(which, property, value) { this.compressors.forEach(pair => pair[which][property].value = value); }
  setMidThreshold(v) { this._set('mid', 'threshold', v); }
  setSideThreshold(v) { this._set('side', 'threshold', v); }
  setMidRatio(v) { this._set('mid', 'ratio', v); }
  setSideRatio(v) { this._set('side', 'ratio', v); }
  setAttack(v) { this.compressors.forEach(pair => { pair.mid.attack.value = pair.side.attack.value = v; }); }
  setRelease(v) { this.compressors.forEach(pair => { pair.mid.release.value = pair.side.release.value = v; }); }
}

class SideEnhancer extends StereoWidener {
  setAmount(value) { this.setWidth(1 + Math.max(0, Math.min(1, value))); }
}

class StereoCorrelation extends StereoWidener {}

class StereoRotator {
  constructor(ac, input, output) {
    this.pairs = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      const ms = midSide(ac, split, left, right);
      const rotatedMid = ac.createGain(), rotatedSide = ac.createGain();
      const mm = ac.createGain(), sm = ac.createGain(), msGain = ac.createGain(), ss = ac.createGain();
      ms.mid.connect(mm); ms.side.connect(sm); ms.mid.connect(msGain); ms.side.connect(ss);
      mm.connect(rotatedMid); sm.connect(rotatedMid);
      msGain.connect(rotatedSide); ss.connect(rotatedSide);
      decodeMidSide(ac, merge, left, right, rotatedMid, rotatedSide);
      this.pairs.push({ mm, sm, msGain, ss });
    });
    this.setAngle(0);
  }
  setAngle(degrees) {
    const angle = degrees * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    this.pairs.forEach(p => { p.mm.gain.value = c; p.sm.gain.value = -s; p.msGain.gain.value = s; p.ss.gain.value = c; });
  }
}

class HaasDelay {
  constructor(ac, input, output) {
    this.pairs = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      const delay = ac.createDelay(0.05), wet = ac.createGain(), dry = ac.createGain();
      const leftDry = ac.createGain();
      split.connect(leftDry, left); leftDry.connect(merge, 0, left);
      split.connect(dry, right); dry.connect(merge, 0, right);
      split.connect(delay, right); delay.connect(wet); wet.connect(merge, 0, right);
      this.pairs.push({ delay, wet, dry });
    });
    this.setDelay(12); this.setMix(0.5);
  }
  setDelay(v) { this.pairs.forEach(p => p.delay.delayTime.value = v / 1000); }
  setMix(v) { this.pairs.forEach(p => { p.wet.gain.value = v; p.dry.gain.value = 1 - v; }); }
}

class Crossfeed {
  constructor(ac, input, output) {
    this.matrices = [];
    routePairs(ac, input, output, (split, merge, left, right) => this.matrices.push(matrixWidth(ac, split, merge, left, right)));
    this.setAmount(0.12);
  }
  setAmount(v) { this.matrices.forEach(m => {
    const amount = Math.max(0, Math.min(0.5, v));
    m.same.forEach(g => g.gain.value = 1 - amount);
    m.cross.forEach(g => g.gain.value = amount);
  }); }
}

class BinauralPanner {
  constructor(ac, input, output) {
    this.panners = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      const sumL = ac.createGain(), sumR = ac.createGain(), mono = ac.createGain();
      sumL.gain.value = sumR.gain.value = 0.5;
      split.connect(sumL, left); split.connect(sumR, right); sumL.connect(mono); sumR.connect(mono);
      const panner = ac.createPanner();
      panner.panningModel = 'HRTF'; panner.distanceModel = 'inverse';
      panner.refDistance = 1; panner.rolloffFactor = 0; mono.connect(panner);
      const stereo = ac.createChannelSplitter(2);
      const dryL = ac.createGain(), dryR = ac.createGain(), wetL = ac.createGain(), wetR = ac.createGain();
      split.connect(dryL, left); split.connect(dryR, right);
      panner.connect(stereo); stereo.connect(wetL, 0); stereo.connect(wetR, 1);
      dryL.connect(merge, 0, left); wetL.connect(merge, 0, left);
      dryR.connect(merge, 0, right); wetR.connect(merge, 0, right);
      this.panners.push({ panner, dryL, dryR, wetL, wetR });
    });
    this.setAzimuth(0); this.setElevation(0); this.setMix(1);
  }
  setAzimuth(v) { this.panners.forEach(({ panner }) => { this._position(panner, v, Math.asin(Math.max(-1, Math.min(1, panner.positionY.value))) * 180 / Math.PI); }); }
  setElevation(v) { this.panners.forEach(({ panner }) => { this._position(panner, Math.atan2(panner.positionX.value, -panner.positionZ.value) * 180 / Math.PI, v); }); }
  _position(panner, azimuth, elevation) {
    const a = azimuth * Math.PI / 180, e = elevation * Math.PI / 180;
    panner.positionX.value = Math.sin(a) * Math.cos(e);
    panner.positionY.value = Math.sin(e);
    panner.positionZ.value = -Math.cos(a) * Math.cos(e);
  }
  setMix(v) { this.panners.forEach(p => { p.wetL.gain.value = p.wetR.gain.value = v; p.dryL.gain.value = p.dryR.gain.value = 1 - v; }); }
}

class PhaseRotator {
  constructor(ac, input, output) {
    this.filters = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      for (const channel of [left, right]) {
        const filter = ac.createBiquadFilter(); filter.type = 'allpass';
        split.connect(filter, channel); filter.connect(merge, 0, channel);
        this.filters.push(filter);
      }
    });
    this.setFrequency(1000);
  }
  setFrequency(v) { this.filters.forEach(filter => filter.frequency.value = v); }
}

class Tremolo {
  constructor(ac, input, output) {
    this.ctx = ac; this.modulators = [];
    const oscillator = ac.createOscillator(), mod = ac.createGain();
    oscillator.type = 'sine'; oscillator.frequency.value = 5; mod.gain.value = 0.25;
    oscillator.connect(mod); oscillator.start();
    routePairs(ac, input, output, (split, merge, left, right) => {
      for (const channel of [left, right]) {
        const amp = ac.createGain(); split.connect(amp, channel); amp.connect(merge, 0, channel);
        mod.connect(amp.gain); this.modulators.push(amp);
      }
    });
    this.oscillator = oscillator; this.depthNode = mod;
  }
  setRate(v) { this.oscillator.frequency.value = v; }
  setDepth(v) { this.depthNode.gain.value = v / 2; }
}

class Vibrato {
  constructor(ac, input, output) {
    this.ctx = ac; this.pairs = [];
    const oscillator = ac.createOscillator(), depth = ac.createGain();
    oscillator.frequency.value = 5; depth.gain.value = 0.003;
    oscillator.connect(depth); oscillator.start();
    routePairs(ac, input, output, (split, merge, left, right) => {
      for (const channel of [left, right]) {
        const delay = ac.createDelay(0.05), wet = ac.createGain(), dry = ac.createGain();
        delay.delayTime.value = 0.015;
        split.connect(delay, channel); delay.connect(wet); wet.connect(merge, 0, channel);
        split.connect(dry, channel); dry.connect(merge, 0, channel);
        depth.connect(delay.delayTime);
        this.pairs.push({ wet, dry });
      }
    });
    this.oscillator = oscillator; this.depthNode = depth;
  }
  setRate(v) { this.oscillator.frequency.value = v; }
  setDepth(v) { this.depthNode.gain.value = v / 1000; }
  setMix(v) { this.pairs.forEach(p => { p.wet.gain.value = v; p.dry.gain.value = 1 - v; }); }
}

class RingModulator {
  constructor(ac, input, output) {
    this.ctx = ac; this.pairs = [];
    this.oscillator = ac.createOscillator(); this.oscillator.frequency.value = 440;
    const modulation = ac.createGain(); modulation.gain.value = 1;
    this.oscillator.connect(modulation); this.oscillator.start();
    routePairs(ac, input, output, (split, merge, left, right) => {
      for (const channel of [left, right]) {
        const ring = ac.createGain(), wet = ac.createGain(), dry = ac.createGain();
        split.connect(ring, channel); modulation.connect(ring.gain); ring.connect(wet);
        wet.connect(merge, 0, channel); split.connect(dry, channel); dry.connect(merge, 0, channel);
        this.pairs.push({ wet, dry });
      }
    });
  }
  setFrequency(v) { this.oscillator.frequency.value = v; }
  setMix(v) { this.pairs.forEach(p => { p.wet.gain.value = v; p.dry.gain.value = 1 - v; }); }
}

const FREQUENCY_SHIFTER_CODE = `
class FrequencyShifterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'frequency', defaultValue: 100, minValue: -2000, maxValue: 2000, automationRate: 'k-rate' },
      { name: 'mix', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }
  constructor() {
    super();
    this.taps = 63; this.center = 31; this.pos = 0; this.phase = 0;
    this.buffers = Array.from({ length: 8 }, () => new Float32Array(this.taps));
    this.coefficients = new Float64Array(this.taps);
    for (let i = 0; i < this.taps; i++) {
      const m = i - this.center;
      if (m && Math.abs(m) % 2 === 1) {
        const window = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (this.taps - 1));
        this.coefficients[i] = 2 * window / (Math.PI * m);
      }
    }
  }
  process(inputs, outputs, params) {
    const input = inputs[0], output = outputs[0], n = output[0].length;
    const rate = params.frequency[0], mix = params.mix[0];
    const step = 2 * Math.PI * rate / sampleRate;
    for (let i = 0; i < n; i++) {
      const phase = this.phase + i * step;
      for (let ch = 0; ch < output.length; ch++) {
        const src = input[ch], dst = output[ch], ring = this.buffers[ch];
        const x = src ? src[i] : 0;
        ring[this.pos] = x;
        let q = 0;
        for (let k = 0; k < this.taps; k++) q += ring[(this.pos - k + this.taps) % this.taps] * this.coefficients[k];
        const delayed = ring[(this.pos - this.center + this.taps) % this.taps];
        const shifted = delayed * Math.cos(phase) - q * Math.sin(phase);
        dst[i] = x * (1 - mix) + shifted * mix;
      }
      this.pos = (this.pos + 1) % this.taps;
    }
    this.phase = (this.phase + n * step) % (2 * Math.PI);
    return true;
  }
}
registerProcessor('frequency-shifter-processor', FrequencyShifterProcessor);
`;

class FrequencyShifter {
  static _loading = new WeakMap();
  static _load(ac) {
    if (!this._loading.has(ac)) {
      const url = URL.createObjectURL(new Blob([FREQUENCY_SHIFTER_CODE], { type: 'application/javascript' }));
      this._loading.set(ac, ac.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url)));
    }
    return this._loading.get(ac);
  }
  constructor(ac, input, output) {
    this.ctx = ac; this.input = input; this.output = output; this.node = null; this.settings = {};
    this._bypassed = true; input.connect(output); this.ready = this._init();
  }
  async _init() {
    await FrequencyShifter._load(this.ctx);
    const channels = this.input.channelCount === 8 ? 8 : 2;
    this.node = new AudioWorkletNode(this.ctx, 'frequency-shifter-processor', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [channels],
      channelCount: channels, channelCountMode: 'explicit', channelInterpretation: 'discrete'
    });
    for (const [key, value] of Object.entries(this.settings)) this.node.parameters.get(key).value = value;
    this._route();
  }
  _route() {
    if (!this.node) return;
    try { this.input.disconnect(this.output); } catch (e) {}
    try { this.input.disconnect(this.node); } catch (e) {}
    try { this.node.disconnect(); } catch (e) {}
    if (this._bypassed) this.input.connect(this.output);
    else { this.input.connect(this.node); this.node.connect(this.output); }
  }
  unbypass() { this._bypassed = false; this._route(); }
  bypass() { this._bypassed = true; this._route(); }
  _set(name, value) {
    this.settings[name] = value;
    if (this.node) this.node.parameters.get(name).value = value;
  }
  setFrequency(v) { this._set('frequency', v); }
  setMix(v) { this._set('mix', v); }
}

class AutoPan {
  constructor(ac, input, output) {
    this.oscillator = ac.createOscillator(); this.oscillator.frequency.value = 2;
    this.modulators = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      const leftAmp = ac.createGain(), rightAmp = ac.createGain();
      split.connect(leftAmp, left); split.connect(rightAmp, right);
      leftAmp.connect(merge, 0, left); rightAmp.connect(merge, 0, right);
      const leftMod = ac.createGain(), rightMod = ac.createGain();
      rightMod.gain.value = -1;
      this.oscillator.connect(leftMod); this.oscillator.connect(rightMod);
      leftMod.connect(leftAmp.gain); rightMod.connect(rightAmp.gain);
      this.modulators.push({ node: leftMod, polarity: 1 }, { node: rightMod, polarity: -1 });
    });
    this.oscillator.start();
    this.setDepth(1);
  }
  setRate(v) { this.oscillator.frequency.value = v; }
  setDepth(v) { this.modulators.forEach(({ node, polarity }) => node.gain.value = polarity * v * 0.5); }
}

class RotarySpeaker {
  constructor(ac, input, output) {
    this.oscillator = ac.createOscillator(); this.oscillator.frequency.value = 4;
    this.panMods = []; this.delayMods = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      for (const [channel, polarity] of [[left, 1], [right, -1]]) {
        const delay = ac.createDelay(0.04), amp = ac.createGain();
        const panMod = ac.createGain(), delayMod = ac.createGain();
        delay.delayTime.value = 0.01; panMod.gain.value = polarity; delayMod.gain.value = 0.002;
        split.connect(delay, channel); delay.connect(amp); amp.connect(merge, 0, channel);
        this.oscillator.connect(panMod); panMod.connect(amp.gain);
        this.oscillator.connect(delayMod); delayMod.connect(delay.delayTime);
        this.panMods.push({ node: panMod, polarity });
        this.delayMods.push(delayMod);
      }
    });
    this.oscillator.start(); this.setDepth(0.8);
  }
  setRate(v) { this.oscillator.frequency.value = v; }
  setDepth(v) {
    this.panMods.forEach(({ node, polarity }) => node.gain.value = polarity * v * 0.5);
    this.delayMods.forEach(node => node.gain.value = v * 0.002);
  }
}

class LeslieSimulator {
  constructor(ac, input, output) {
    this.lowOsc = ac.createOscillator(); this.highOsc = ac.createOscillator();
    this.lowOsc.frequency.value = 0.8; this.highOsc.frequency.value = 6;
    this.modulators = [];
    routePairs(ac, input, output, (split, merge, left, right) => {
      for (const [type, oscillator] of [['lowpass', this.lowOsc], ['highpass', this.highOsc]]) {
        const filters = [];
        for (const channel of [left, right]) {
          const filter = ac.createBiquadFilter(); filter.type = type; filter.frequency.value = 900;
          const amp = ac.createGain(), mod = ac.createGain();
          split.connect(filter, channel); filter.connect(amp); amp.connect(merge, 0, channel);
          mod.gain.value = channel === left ? 1 : -1;
          oscillator.connect(mod); mod.connect(amp.gain);
          filters.push({ amp, mod });
        }
        this.modulators.push(...filters.map(x => ({ node: x.mod, polarity: Math.sign(x.mod.gain.value) })));
      }
    });
    this.lowOsc.start(); this.highOsc.start(); this.setDepth(0.8);
  }
  setLowRate(v) { this.lowOsc.frequency.value = v; }
  setHighRate(v) { this.highOsc.frequency.value = v; }
  setDepth(v) { this.modulators.forEach(({ node, polarity }) => node.gain.value = polarity * v * 0.5); }
}
