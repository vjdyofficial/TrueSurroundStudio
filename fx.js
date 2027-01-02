let master = { volume: 1, fx: [] }, masterView = false, busView = -1; // master track, used by renderer.js and master.js
const fxFs = require('fs'), fxPath = require('path');
const load = (file, name) => new Function(fxFs.readFileSync(fxPath.join(__dirname, 'processors', file + '.js'), 'utf8') + `\n;return ${name};`)();
// name: [file, class, [[method, label, min, max, default]]]
const eqBands = Array.from({ length: 12 }, (_, i) => ['band' + i, 'Band ' + (i + 1), -12, 12, 0]);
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

function buildChain(ac, list, source, made) {
  let node = source;
  for (const item of list) {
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
      if (item.type === 'NoiseReduction') await fx.ready;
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
