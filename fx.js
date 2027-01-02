let master = { volume: 1, fx: [] }, masterView = false, busView = -1; // master track, used by renderer.js and master.js
const fxFs = require('fs'), fxPath = require('path');
const load = (file, name) => new Function(fxFs.readFileSync(fxPath.join(__dirname, 'processors', file + '.js'), 'utf8') + `\n;return ${name};`)();
// name: [file, class, [[method, label, min, max, default]]]
// same order as this.frequencies in processors/Equalizer.js
const EQ_FREQUENCIES = [31.5, 63, 125, 200, 250, 500, 750, 1000, 2000, 4000, 8000, 16000];
const eqBands = EQ_FREQUENCIES.map((f, i) => ['band' + i, f < 1000 ? f + ' Hz' : f / 1000 + ' kHz', -12, 12, 0, 'dB']);
const FX = {
  TrueSound: ['truesound','TrueSound',[['strength','Strength',0,1,0.5,'%'],['focus','Focus',100,8000,1500,'Hz'],['delay','Delay',-5,5,0,'ms'],['chorusRate','Chorus rate',0.05,2.5,0.05,'Hz'],['chorusDepth','Chorus depth',0,5,0,''],['wide','Wide',0,1,0,'%'],['juno','Juno',0,1,0,'%'],['atmosphere','Atmosphere',0,1,0,'%'],['mix','Mix',0,1,0.5,'%']]],
  Virtualizer: ['virtualizer','Virtualizer',[['setMultiplier','Multiplier',0.5,2,1,'x'],['setSeparation','Separation',-1,1,1,''],['setFrontStereoOutput','Front',0.25,1,1,'%'],['setSideSurroundOutput','Side',0.25,1,1,'%'],['setRearSurroundOutput','Rear',0.25,1,1,'%'],['setDelayTime','Echo time',0.015,0.04,0.015,'s'],['setDelayGain','Echo level',0.15,0.8,0.5,'%'],['enableDelay','Echo on',0,1,0,'bool'],['setOutputMode','Safe Output',0,1,0,'bool']]],
  ReverseStereo: ['reverse','ReverseStereo',[]],
  Equalizer: ['Equalizer', 'Equalizer', eqBands],
  Compressor: ['Compressor', 'Compressor', [['setThreshold','Threshold',-100,0,0,'dB'],['setRatio','Ratio',1,12,4,''],['setAttack','Attack',0.005,0.1,0.005,'s'],['setRelease','Release',0,1,0.25,'s'],['setKnee','Knee',0,40,0,'dB']]],
  Bass: ['Tones', 'BassEffect', [['setGain', 'Gain', -18, 18, 0]]],
  Mid: ['Tones', 'MidEffect', [['setGain', 'Gain', -18, 18, 0]]],
  Treble: ['Tones', 'TrebleEffect', [['setGain', 'Gain', -18, 18, 0]]],
  Cutoff: ['Cutoff', 'CutoffEffect', [['setFrequency', 'Frequency', 20, 20000, 20000], ['setQ', 'Q', .1, 20, 1]]],
  Reverb: ['Reverb', 'ReverbEffect', [['setDry','Dry',0.1,1,1,'%'],['setWet','Wet',0.1,1.5,0.35,'%'],['ir0','Diffusion',0,0.2,0.1,''],['ir1','Density',0,1,1,''],['ir2','Reflection',0.05,1,1,''],['ir3','Pre-delay',0,0.04,0.02,'s'],['ir4','Decay',0.2,3,1.5,'s'],['ir5','Ratio',0.1,1.5,1,'']]],
  Echo: ['Echo', 'Echo', [['wet','Wet',0,1,.5,'%'],['time','Time',1,2000,250,'ms'],['feedback','Feedback',0,1,.5,'%'],['echoes','Echoes',1,10,3,'repeats']]],
  Chorus: ['Chorus', 'Chorus', [['wet','Wet',0,1,.5,'%'],['depth','Depth',0,1,.5,'%'],['rate','Rate',.05,10,1,'Hz'],['delay','Delay',5,50,20,'ms'],['voices','Voices',1,6,3,'voices'],['spread','Spread',0,1,.5,'%'],['feedback','Feedback',0,.7,0,'%'],['lowcut','Low cut',20,1000,100,'Hz']]],
  Flanger: ['Flanger', 'Flanger', [['setWet','Wet',0,1,.5,'%'],['setDepth','Depth',0,1,.5,'%'],['setCycleBeats','Cycle',2,128,8,'beats'],['setBpm','Tempo',40,250,120,'BPM'],['setClipperThreshold','Clip threshold',.85,1,1,'clip'],['setClipperMax','Clip max',-48,3,0,'dB'],['setFeedback','Feedback',0,.95,.5,'%']]],
  Phaser: ['Phaser', 'Phaser', [['wet','Wet',0,1,1,'%'],['depth','Depth',0,1,.6,'%'],['rate','Rate',.01,8,.4,'Hz'],['center','Center',100,4000,800,'Hz'],['stages','Stages',2,12,6,'stages'],['feedback','Feedback',-.9,.9,0,'%'],['spread','Spread',0,1,.5,'%']]],
  Bitcrusher: ['Bitcrusher', 'BitCrusher', [['setBits', 'Bits', 8, 32, 12], ['setDownsample', 'Downsample', 1, 64, 4], ['setShape', 'OSC Shape', 0, 3, 0, 'shape'], ['setWet', 'Mix', 0, 1, 1]]],
  PitchShift: ['PitchShiftHQ', 'PitchShiftHQ', [['semitones','Semitones',-12,12,0,'st']]],
  A4Tuning: ['Tuning', 'A4Tuning', [['setFrequency','A4',415,465,440,'Hz']]]
};
// processors/Resampler.js (the built-in 'Resampler' entry is shown as TrueAir)
FX.Sampler = ['Resampler', 'ResamplerEffect', [['setCutoff', 'Cutoff', 100, 20000, 4595, 'Hz'], ['setDrive', 'Drive', 0, 1, 0.5, '%'], ['setAirBoost', 'Air boost', -12, 12, 3, 'dB'], ['setMix', 'Mix', 0, 1, 0.2, '%']]];
const classes = {};
const SHAPES = ['square', 'sine', 'triangle', 'saw'];
const SHAPE_PATHS = ['M2 14V3H14V14H26V3', 'M2 9C6-1 10-1 14 9S22 19 26 9', 'M2 14L8 3L20 15L26 4', 'M2 14L14 3V14L26 3V14'];
function setParam(fx, key, v) {
  if (/^ir\d$/.test(key)) {
    fx.irValues ||= [.1, 1, 1, .02, 1.5, 1];
    fx.irValues[key[2]] = v;
    clearTimeout(fx.irTimer);
    fx.irTimer = setTimeout(() => fx.setIR(...fx.irValues, document.createElement('canvas')), 60);
    return;
  }
  if (key === 'setShape') return fx.setShape(SHAPES[v]);
  if (key.startsWith('band')) fx.setGain(Number(key.slice(4)), v);
  else if (typeof fx[key] === 'function') fx[key](v);
  else if (key === 'semitones') fx.transpose = v;
}
// wraps addModule so we can wait until every worklet is ready
function tracker(ac) {
  const pending = [], add = ac.audioWorklet.addModule.bind(ac.audioWorklet);
  if (!ac.pending) {
    ac.pending = pending;
    ac.audioWorklet.addModule = url => { const p = add(url); ac.pending.push(p); return p; };
  }
  return async () => { await Promise.all(ac.pending); await new Promise(r => setTimeout(r, 30)); };
}
// Balance: trims the left group (L, RL, SL) or the right group (R, RR, SR). C and SUB pass untouched.
// Channel order: L R C LFE RL RR SL SR
FX.Balance = ['', 'Balance', [['setBalance', 'Balance (left / right)', -1, 1, 0, '']]];
classes.Balance = class {
  constructor(ac, input, output) {
    this.ac = ac;
    const split = ac.createChannelSplitter(8), merge = ac.createChannelMerger(8);
    const gains = Array.from({ length: 8 }, (_, i) => {
      const g = ac.createGain();
      split.connect(g, i); g.connect(merge, 0, i);
      return g;
    });
    this.left = [0, 4, 6].map(i => gains[i]);
    this.right = [1, 5, 7].map(i => gains[i]);
    input.connect(split); merge.connect(output);
  }
  setBalance(v) {
    const b = Math.max(-1, Math.min(1, Number(v) || 0)), t = this.ac.currentTime;
    for (const g of this.left) g.gain.setTargetAtTime(Math.min(1, 1 - b), t, 0.01);
    for (const g of this.right) g.gain.setTargetAtTime(Math.min(1, 1 + b), t, 0.01);
  }
};

// Vocoder: the input's tone shape drives one sawtooth note (robot voice). Native nodes only, 12 bands.
FX.Vocoder = ['', 'Vocoder', [['setNote', 'Note (36 = C2, 48 = C3)', 24, 72, 45, ''], ['setResponse', 'Response (Hz)', 5, 60, 25, ''], ['setMix', 'Mix', 0, 1, 1, '%']]];
classes.Vocoder = class {
  constructor(ac, input, output) {
    this.ac = ac;
    const mono = () => new GainNode(ac, { channelCount: 1, channelCountMode: 'explicit' });
    const source = mono(), carrier = new OscillatorNode(ac, { type: 'sawtooth', frequency: 110 });
    this.carrier = carrier;
    this.dry = ac.createGain(); this.wet = ac.createGain(); this.dry.gain.value = 0;
    const makeup = new GainNode(ac, { gain: 12 });
    const abs = Float32Array.from({ length: 257 }, (_, i) => Math.abs(i / 128 - 1));
    input.connect(source); input.connect(this.dry).connect(output);
    makeup.connect(this.wet).connect(output);
    this.followers = [];
    for (let i = 0; i < 12; i++) {
      const band = () => new BiquadFilterNode(ac, { type: 'bandpass', frequency: 120 * Math.pow(60, i / 11), Q: 4.5 });
      const analysis = band(), voice = band(), rectify = new WaveShaperNode(ac, { curve: abs });
      const follow = new BiquadFilterNode(ac, { type: 'lowpass', frequency: 25, Q: -3 });
      const level = new GainNode(ac, { gain: 0 });
      source.connect(analysis).connect(rectify).connect(follow).connect(level.gain);
      carrier.connect(voice).connect(level).connect(makeup);
      this.followers.push(follow);
    }
    carrier.start();
  }
  setNote(n) { this.carrier.frequency.setTargetAtTime(440 * Math.pow(2, (Math.round(n) - 69) / 12), this.ac.currentTime, 0.01); }
  setResponse(hz) { for (const f of this.followers) f.frequency.value = hz; }
  setMix(m) { this.wet.gain.value = m; this.dry.gain.value = 1 - m; }
  destroy() { try { this.carrier.stop(); } catch {} this.carrier.disconnect(); }
};

// VHS, Detune and Radio use native nodes only.
const loopSource = (ac, seconds, at) => {
  const buffer = ac.createBuffer(1, Math.round(ac.sampleRate * seconds), ac.sampleRate), d = buffer.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = at(i / d.length);
  return new AudioBufferSourceNode(ac, { buffer, loop: true });
};
const softClip = drive => Float32Array.from({ length: 1025 }, (_, i) => Math.tanh(drive * (i / 512 - 1)) / Math.tanh(drive));
const lowHigh = (ac, type, frequency) => new BiquadFilterNode(ac, { type, frequency, Q: -3 });

FX.VHS = ['', 'VHS', [['setWobble', 'Wow & flutter', 0, 1, 0.4, '%'], ['setTone', 'Tone (Hz)', 2000, 12000, 6000, ''], ['setHiss', 'Tape hiss', 0, 1, 0.25, '%']]];
classes.VHS = class {
  constructor(ac, input, output) {
    const delay = new DelayNode(ac, { delayTime: 0.012 });
    this.low = lowHigh(ac, 'lowpass', 6000);
    input.connect(delay).connect(new WaveShaperNode(ac, { curve: softClip(1.6) })).connect(this.low).connect(lowHigh(ac, 'highpass', 60)).connect(output);
    this.depths = [[0.7, 0.003], [7.3, 0.00025]].map(([hz, depth]) => {
      const lfo = new OscillatorNode(ac, { frequency: hz }), amount = new GainNode(ac, { gain: 0 });
      lfo.connect(amount).connect(delay.delayTime); lfo.start();
      return { lfo, amount, depth };
    });
    this.noise = loopSource(ac, 2, () => Math.random() * 2 - 1);
    this.hiss = new GainNode(ac, { gain: 0 });
    this.noise.connect(lowHigh(ac, 'highpass', 3000)).connect(this.hiss).connect(output); this.noise.start();
  }
  setWobble(v) { for (const d of this.depths) d.amount.gain.value = d.depth * v; }
  setTone(hz) { this.low.frequency.value = hz; }
  setHiss(v) { this.hiss.gain.value = v * 0.03; }
  destroy() { for (const s of [this.noise, ...this.depths.map(d => d.lfo)]) try { s.stop(); } catch {} }
};

// Two crossfading delay heads shift the pitch by a few cents.
FX.Detune = ['', 'Detune', [['setCents', 'Detune (cents)', -50, 50, 15, ''], ['setMix', 'Mix', 0, 1, 0.5, '%']]];
classes.Detune = class {
  constructor(ac, input, output) {
    this.dry = ac.createGain(); this.wet = ac.createGain();
    input.connect(this.dry).connect(output); this.wet.connect(output);
    this.sources = [];
    const T = 0.1, t = ac.currentTime;
    this.heads = [0, T / 2].map(offset => {
      const delay = ac.createDelay(1), fade = new GainNode(ac, { gain: 0 }), depth = new GainNode(ac, { gain: 0 });
      const ramp = loopSource(ac, T, p => p), window_ = loopSource(ac, T, p => Math.sin(Math.PI * p) ** 2);
      input.connect(delay).connect(fade).connect(this.wet);
      ramp.connect(depth).connect(delay.delayTime); window_.connect(fade.gain);
      ramp.start(t, offset); window_.start(t, offset); this.sources.push(ramp, window_);
      return { delay, depth, T };
    });
    this.setCents(15); this.setMix(0.5);
  }
  setCents(c) {
    const slope = Math.pow(2, c / 1200) - 1; // delay seconds gained or lost per second
    for (const { delay, depth, T } of this.heads) {
      depth.gain.value = -slope * T;
      delay.delayTime.value = Math.max(0, slope * T) + 0.005;
    }
  }
  setMix(m) { this.wet.gain.value = m; this.dry.gain.value = 1 - m; }
  destroy() { for (const s of this.sources) try { s.stop(); } catch {} }
};

FX.Radio = ['', 'Radio', [['setBand', 'Bandwidth (Hz)', 1500, 6000, 3000, ''], ['setDrive', 'Drive', 1, 10, 3, ''], ['setStatic', 'Static', 0, 1, 0.2, '%']]];
classes.Radio = class {
  constructor(ac, input, output) {
    this.shaper = new WaveShaperNode(ac, { curve: softClip(3) });
    this.low = lowHigh(ac, 'lowpass', 3000);
    input.connect(lowHigh(ac, 'highpass', 400)).connect(this.shaper).connect(this.low).connect(output);
    this.noise = loopSource(ac, 3, () => (Math.random() < 0.0008 ? 6 : 1) * (Math.random() * 2 - 1));
    this.level = new GainNode(ac, { gain: 0 });
    this.noise.connect(lowHigh(ac, 'bandpass', 2000)).connect(this.level).connect(output); this.noise.start();
  }
  setBand(hz) { this.low.frequency.value = hz; }
  setDrive(d) { this.shaper.curve = softClip(Math.max(1, d)); }
  setStatic(v) { this.level.gain.value = v * 0.08; }
  destroy() { try { this.noise.stop(); } catch {} }
};

// Gain, Imbalance, Limiter and Noise Gate keep every channel.
const dbToGain = db => Math.pow(10, db / 20);

FX.Gain = ['', 'Gain', [['setGain', 'Gain (dB)', -24, 24, 0, '']]];
classes.Gain = class {
  constructor(ac, input, output) { this.node = ac.createGain(); input.connect(this.node).connect(output); }
  setGain(db) { this.node.gain.value = dbToGain(db); }
};

// Imbalance: sets each speaker's level on its own. Channel order: L R C LFE RL RR SL SR
const SPEAKERS = ['L', 'R', 'C', 'SUB', 'RL', 'RR', 'SL', 'SR'];
FX.Imbalance = ['', 'Imbalance', SPEAKERS.map(n => ['set' + n, n + ' (dB)', -24, 12, 0, ''])];
classes.Imbalance = class {
  constructor(ac, input, output) {
    const split = ac.createChannelSplitter(8), merge = ac.createChannelMerger(8);
    SPEAKERS.forEach((n, i) => {
      const g = ac.createGain();
      split.connect(g, i); g.connect(merge, 0, i);
      this['set' + n] = db => { g.gain.value = dbToGain(db); };
    });
    input.connect(split); merge.connect(output);
  }
};

// One small worklet does both: the peak across all channels drives one shared gain.
const DYNAMICS = `registerProcessor('studio-dynamics', class extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.p = o.processorOptions; this.gain = 1; this.env = 0; this.alive = true;
    this.port.onmessage = e => e.data === 'stop' ? this.alive = false : Object.assign(this.p, e.data);
  }
  process(inputs, outputs) {
    const input = inputs[0], output = outputs[0], p = this.p;
    if (!input.length) return this.alive;
    const coef = ms => 1 - Math.exp(-1000 / (ms * sampleRate));
    const release = coef(p.release), attack = coef(2), fall = coef(20);
    const limit = Math.pow(10, p.level / 20);
    for (let i = 0; i < input[0].length; i++) {
      let peak = 0;
      for (const ch of input) peak = Math.max(peak, Math.abs(ch[i]));
      if (p.mode === 'limiter') {
        const target = peak > limit ? limit / peak : 1;
        this.gain = target < this.gain ? target : this.gain + (target - this.gain) * release;
      } else {
        this.env = peak > this.env ? peak : this.env - this.env * fall;
        const target = this.env > limit ? 1 : 0;
        this.gain += (target - this.gain) * (target > this.gain ? attack : release);
      }
      for (let c = 0; c < output.length; c++) output[c][i] = input[c][i] * this.gain;
    }
    return this.alive;
  }
});`;
const dynamicsModules = new WeakMap();
const dynamics = mode => class {
  constructor(ac, input, output) {
    this.settings = mode === 'limiter' ? { mode, level: -1, release: 80 } : { mode, level: -45, release: 150 };
    if (!dynamicsModules.has(ac)) {
      const url = URL.createObjectURL(new Blob([DYNAMICS], { type: 'application/javascript' }));
      dynamicsModules.set(ac, ac.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url)));
    }
    this.ready = dynamicsModules.get(ac).then(() => {
      this.node = new AudioWorkletNode(ac, 'studio-dynamics', { processorOptions: { ...this.settings } });
      input.connect(this.node).connect(output);
    });
  }
  send(values) { Object.assign(this.settings, values); this.node?.port.postMessage(values); }
  setCeiling(db) { this.send({ level: db }); }
  setThreshold(db) { this.send({ level: db }); }
  setRelease(ms) { this.send({ release: ms }); }
  destroy() { this.node?.port.postMessage('stop'); this.node?.disconnect(); }
};
FX.Limiter = ['', 'Limiter', [['setCeiling', 'Ceiling (dB)', -24, 0, -1, ''], ['setRelease', 'Release (ms)', 10, 500, 80, '']]];
classes.Limiter = dynamics('limiter');
FX.NoiseGate = ['', 'NoiseGate', [['setThreshold', 'Threshold (dB)', -80, -10, -45, ''], ['setRelease', 'Release (ms)', 10, 1000, 150, '']]];
classes.NoiseGate = dynamics('gate');

// TrueAtmo: spatial ambience plus an 8D orbit. Channel order: L R C LFE RL RR SL SR
const ATMO = `registerProcessor('true-atmo', class extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.p = o.processorOptions; this.alive = true; this.angle = 0; this.pos = 0;
    this.mid = new Float32Array(8192); this.side = new Float32Array(8192);
    this.earL = 0; this.earR = 0;
    this.port.onmessage = e => e.data === 'stop' ? this.alive = false : Object.assign(this.p, e.data);
  }
  process(inputs, outputs) {
    const input = inputs[0], out = outputs[0], p = this.p;
    const L = input[0], R = input[1] || L, n = out[0].length, buf = this.mid, side = this.side;
    const ring = [[-150, 4], [-90, 6], [-30, 0], [30, 1], [90, 7], [150, 5], [210, 4]];
    const back = ms => (this.pos - Math.round(ms * sampleRate / 1000)) & 8191;
    for (let i = 0; i < n; i++) {
      const l = L ? L[i] : 0, r = R ? R[i] : 0, m = (l + r) / 2;
      buf[this.pos] = m; side[this.pos] = (l - r) / 2;
      this.angle = (this.angle + p.speed / sampleRate) % 1;
      const a = this.angle * 2 * Math.PI, orbit = p.orbit, space = p.space;
      const amb1 = side[back(13)] + 0.5 * buf[back(23)], amb2 = -side[back(17)] + 0.5 * buf[back(31)];
      for (let c = 2; c < out.length; c++) out[c][i] = input[c] ? input[c][i] : 0;
      let left = l * (1 - orbit), right = r * (1 - orbit);
      if (p.output < 0.5) {
        // headphones: level, ear delay and a duller far ear and rear
        const x = Math.sin(a), rear = Math.max(0, -Math.cos(a));
        const nl = buf[back(Math.max(0, x) * 0.65)] * Math.cos((x * 0.85 + 1) * Math.PI / 4);
        const nr = buf[back(Math.max(0, -x) * 0.65)] * Math.sin((x * 0.85 + 1) * Math.PI / 4);
        this.earL += (nl - this.earL) * (1 - 0.6 * Math.max(0, x) - 0.35 * rear);
        this.earR += (nr - this.earR) * (1 - 0.6 * Math.max(0, -x) - 0.35 * rear);
        left += this.earL * orbit * 1.4 + amb1 * space * 0.5;
        right += this.earR * orbit * 1.4 + amb2 * space * 0.5;
        out[0][i] = left; out[1][i] = right;
      } else {
        out[0][i] = left; out[1][i] = right;
        let deg = this.angle * 360; if (deg > 180) deg -= 360; if (deg < -150) deg += 360;
        let k = 0; while (k < 5 && deg > ring[k + 1][0]) k++;
        const f = (deg - ring[k][0]) / (ring[k + 1][0] - ring[k][0]);
        out[ring[k][1]][i] += m * orbit * Math.cos(f * Math.PI / 2);
        out[ring[k + 1][1]][i] += m * orbit * Math.sin(f * Math.PI / 2);
        out[4][i] += amb1 * space; out[5][i] += amb2 * space;
        out[6][i] += amb2 * space * 0.7; out[7][i] += amb1 * space * 0.7;
      }
      this.pos = (this.pos + 1) & 8191;
    }
    return this.alive;
  }
});`;
const atmoModules = new WeakMap();
FX.TrueAtmo = ['', 'TrueAtmo', [['setOutput', 'Output: 0 headphones, 1 speakers 7.1', 0, 1, 0, ''], ['setOrbit', '8D amount', 0, 1, 0.8, '%'], ['setSpeed', '8D speed (turns per second)', 0, 0.5, 0.12, ''], ['setSpace', 'Atmos space', 0, 1, 0.5, '%']]];
classes.TrueAtmo = class {
  constructor(ac, input, output) {
    this.settings = { output: 0, orbit: 0.8, speed: 0.12, space: 0.5 };
    if (!atmoModules.has(ac)) {
      const url = URL.createObjectURL(new Blob([ATMO], { type: 'application/javascript' }));
      atmoModules.set(ac, ac.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url)));
    }
    this.ready = atmoModules.get(ac).then(() => {
      this.node = new AudioWorkletNode(ac, 'true-atmo', { outputChannelCount: [8], processorOptions: { ...this.settings } });
      input.connect(this.node).connect(output);
    });
  }
  send(v) { Object.assign(this.settings, v); this.node?.port.postMessage(v); }
  setOutput(v) { this.send({ output: Math.round(v) }); }
  setOrbit(v) { this.send({ orbit: v }); }
  setSpeed(v) { this.send({ speed: v }); }
  setSpace(v) { this.send({ space: v }); }
  destroy() { this.node?.port.postMessage('stop'); this.node?.disconnect(); }
};

function buildChain(ac, list, source, made) {
  let node = source;
  for (const item of list) {
    if (item.bypass) continue; // left out of the chain, settings kept
    const [file, cls, params] = FX[item.type];
    const C = classes[cls] ||= load(file, cls);
    const input = ac.createGain(), output = ac.createGain();
    node.connect(input);
    let fx;
    const surround = typeof master !== 'undefined' && list === master.fx;
    if (STEREO_FX_TYPES.has(item.type)) {
      input.channelCount = surround ? 8 : 2; input.channelCountMode = 'explicit';
      output.channelCount = surround ? 8 : 2; output.channelCountMode = 'explicit';
      if (surround) input.channelInterpretation = 'discrete';
      if (surround) output.channelInterpretation = 'discrete';
    }
    // a mono source feeds both sides, so balance has something on the right
    if (item.type === 'Balance' && source.channelCountMode === 'explicit' && source.channelCount === 1) { input.channelCount = 2; input.channelCountMode = 'explicit'; }
    if (item.type === 'NoiseReduction') { fx = new C(ac, output, surround ? 8 : 2); input.connect(fx); }
    else if (item.type === 'PitchShift') { fx = new C(ac); input.connect(fx); fx.connect(output); }
    else if (item.type === 'ReverseStereo') { fx = new C(ac, 2); input.connect(fx.input); fx.connect(output); fx.reverse(true); }
    else fx = new C(ac, input, output);
    const start = async () => {
      if (item.type === 'NoiseReduction' || item.type === 'TrueAtmo' || item.type === 'Sampler' || item.type === 'Limiter' || item.type === 'NoiseGate') await fx.ready;
      if (item.type === 'A4Tuning') await fx.init();
      (fx.Unbypass || fx.unbypass)?.call(fx);
      if (item.type === 'ParametricEQ') {
        const values = item.values || {};
        const bands = Array.isArray(values.bands) ? values.bands : PARAMETRIC_DEFAULT_BANDS.map((band, i) => ({
          ...band,
          frequency: values['f' + i] ?? band.frequency,
          gain: values['g' + i] ?? band.gain,
          q: values['q' + i] ?? band.q
        }));
        fx.setBands(bands);
      } else {
        for (const p of params) if (item.values[p[0]] !== undefined) setParam(fx, p[0], item.values[p[0]]);
      }
      if (item.type === 'Reverb') { clearTimeout(fx.irTimer); await fx.setIR(...(fx.irValues || [.1, 1, 1, .02, 1.5, 1]), document.createElement('canvas')); }
    };
    made.set(item, { fx, start });
    node = output;
  }
  return node;
}

const INTEGER = ['enableDelay', 'echoes', 'voices', 'stages', 'setCycleBeats', 'setBpm'];
const HALF_STEP = ['semitones'];
const stepFor = (k, min, max) => HALF_STEP.includes(k) ? 0.5 : INTEGER.includes(k) ? 1 : (max - min) > 100 ? 1 : .001;
function formatParam(v, unit = '') {
  if (unit === 'gain') return v <= 0.001 ? '-60.0 dB' : (20 * Math.log10(v)).toFixed(1) + ' dB';
  if (unit === '%') return Math.round(v * 100) + ' %';
  if (unit === 'clip') return (-100 + v * 100).toFixed(0) + ' dB';
  return +v.toFixed(2) + (unit ? ' ' + unit : '');
}
// volume-like effect parameters read in decibels
for (const [, , params] of Object.values(FX))
  for (const p of params) if (p[5] === '%' && /^(setDry|setWet|wet|mix|setDelayGain|set\w+Output)$/.test(p[0])) p[5] = 'gain';

const prefs = () => JSON.parse(localStorage.getItem('settings') || '{}');
