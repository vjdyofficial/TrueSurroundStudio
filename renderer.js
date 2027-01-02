const { ipcRenderer } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFile } = require('child_process');
const ffmpeg = require('ffmpeg-static');
const $ = id => document.getElementById(id);
let PX = 50, snap = true;
const PAIRS = [[0, 'L / R (1-2)'], [2, 'C / LFE (3-4)'], [4, 'BL / BR (5-6)'], [6, 'SL / SR (7-8)']];
const CH = ['L', 'R', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR'];
const POS = [[-1, 1], [1, 1], [0, 1], null, [-1, -1], [1, -1], [-1, 0], [1, 0]];
const ctx = new AudioContext({ latencyHint: 'balanced' }), cache = new Map(); // bigger buffer, fewer underruns
const reverseBuffers = new WeakMap();
function reverseBuffer(buffer) {
  if (!reverseBuffers.has(buffer)) {
    const reversed = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      reversed.copyToChannel(buffer.getChannelData(channel).slice().reverse(), channel);
    }
    reverseBuffers.set(buffer, reversed);
  }
  return reverseBuffers.get(buffer);
}
let multi = ctx.destination.maxChannelCount >= 8;
if (multi) { ctx.destination.channelCount = 8; ctx.destination.channelInterpretation = 'discrete'; }
let trackKind = t => {
  if (t?.kind && ['mono', 'stereo', 'multi', 'midi'].includes(t.kind)) return t.kind;
  if (t?.clips?.some(c => c.notes)) return 'midi';
  if (t?.mode === 'original' || t?.mode === 'surround') return 'multi';
  return 'stereo';
};
const KIND_META = {
  mono: { label: 'Mono', icon: 'monoch', channels: 1 },
  stereo: { label: 'Stereo', icon: 'stereoch', channels: 2 },
  multi: { label: 'Multichannel', icon: '71ch', channels: 8 },
  midi: { label: 'MIDI', icon: 'midi', channels: 2 }
};
const newTrack = (kind = 'stereo') => ({
  kind,
  volume: 1,
  mode: kind === 'multi' ? 'surround' : 'pan',
  pan: 0, x: 0, y: 1, lfe: 0, out: 0, mute: false, solo: false,
  pitch: 0, tune: 440, name: '', color: kind === 'midi' ? '#4f5d95' : kind === 'mono' ? '#2e6f5e' : kind === 'multi' ? '#7a4b6e' : '#34495e',
  in: kind === 'mono' ? '1' : 'auto', pair: 0, fx: [], wave: 'triangle', attack: 0.01, release: 0.2, clips: []
});
let propsOpen = false;
function setPropsOpen(open) {
  propsOpen = !!open;
  document.body.classList.toggle('props-hidden', !propsOpen);
  const btn = $('props');
  if (btn) btn.classList.toggle('on', propsOpen);
  if (propsOpen && typeof panel === 'function') panel();
}
document.body.classList.add('props-hidden');
let tracks = [newTrack('stereo')], cur = 0, sel = null, head = 0, playing = null;
let clock = () => $('clock').textContent = String(Math.floor(head / 60)).padStart(2, '0') + ':' + (head % 60).toFixed(2).padStart(5, '0');
const status = t => {
  if (t) (/^(Error|Preview):/.test(t) ? console.error : console.log)(t); // also show in DevTools / Developer Console
  $('status').textContent = t || `${head.toFixed(2)} s | Output: ${multi ? '8 channels' : 'stereo downmix'}`;
};
const end = () => Math.max(0, ...tracks.flatMap(t => t.clips.map(c => c.start + c.dur)));

// gains for the 8 channels (surround and specific modes)
function gains(t) {
  if (t.mode === 'specific') return CH.map((_, i) => +(i === t.out));
  const w = POS.map(p => p ? 1 / ((p[0] - t.x) ** 2 + (p[1] - t.y) ** 2 + 0.05) : 0);
  const n = Math.hypot(...w);
  return w.map((v, i) => i === 3 ? t.lfe : v / n);
}

async function getBuffer(file) {
  if (cache.has(file)) return cache.get(file);
  const bytes = await fs.promises.readFile(file);
  try {
    const data = new Uint8Array(bytes);
    const buffer = await ctx.decodeAudioData(data.buffer);
    cache.set(file, buffer);
    return buffer;
  } catch (decodeError) {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'decode-audio-'));
    try {
      const wav = path.join(dir, 'decoded.wav');
      await new Promise((resolve, reject) => execFile(ffmpeg, ['-y', '-i', file, '-map', '0:a:0', '-vn', '-c:a', 'pcm_f32le', wav],
        { windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
        (error, _stdout, stderr) => {
          if (!error) return resolve();
          const details = stderr.trim().split(/\r?\n/).at(-1);
          reject(new Error(details || error.message));
        }));
      const pcm = await fs.promises.readFile(wav);
      const data = pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength);
      const buffer = await ctx.decodeAudioData(data);
      cache.set(file, buffer);
      return buffer;
    } catch (fallbackError) {
      throw new Error(`Could not decode ${path.basename(file)}: ${decodeError.message}; FFmpeg fallback failed: ${fallbackError.message}`);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  }
}

// 8 channel bus, folded to stereo when needed
function makeBus(ac, stereo, made, live) {
  const bus = ac.createChannelMerger(8), end = masterStrip(ac, bus, made, live);
  if (!stereo) { end.connect(ac.destination); return bus; }
  const split = ac.createChannelSplitter(8), out = ac.createChannelMerger(2);
  end.connect(split);
  [[1, 0], [0, 1], [.707, .707], [.5, .5], [.707, 0], [0, .707], [.707, 0], [0, .707]].forEach((m, i) =>
    m.forEach((v, side) => { if (!v) return; const g = ac.createGain(); g.gain.value = v; split.connect(g, i); g.connect(out, 0, side); }));
  out.connect(ac.destination);
  return bus;
}

// Reversed audio shorter than its clip gives a negative offset: the missing tail becomes silence first.
function startSource(s, at, offset, duration) {
  const wait = Math.max(0, -offset);
  if (duration > wait) s.start(at + wait, Math.max(0, offset), duration - wait);
}

async function schedule(ac, from, stereo, live) {
  const reverse = live && reversePlayback;
  const nodes = [], cleanups = [], mixers = [], made = new Map(), ready = tracker(ac), bus = makeBus(ac, stereo, made, live), sendTo = buildBuses(ac, made);
  // Live playback plays SoundFont MIDI note-by-note in real time; offline export still renders fully
  // reverse needs audio, so MIDI is rendered before anything is scheduled; a clip that fails is skipped there
  if (!live || reverse) await prepareMidi(reverse);
  await prepareShifts();
  for (const t of tracks) for (const i of t.fx || []) i.values ||= {};
  const starts = [];
  let when = 0;
  for (const t of tracks) {
    const kind = trackKind(t);
    const input = ac.createGain(), vol = ac.createGain();
    const av = ac.createGain();
    if (kind === 'mono') { input.channelCount = 1; input.channelCountMode = 'explicit'; }
    else if (kind === 'stereo' || kind === 'midi') { input.channelCount = 2; input.channelCountMode = 'explicit'; }
    else { input.channelCount = 8; input.channelCountMode = 'explicit'; input.channelInterpretation = 'discrete'; }
    buildChain(ac, t.fx || [], input, made).connect(av).connect(vol);
    // Live real-time SoundFont MIDI track (single shared synth; rendered audio plays instead if cached!)
    const hasUnrenderedSf = live && trackKind(t) === 'midi' && instrumentOf(t) !== 'osc' &&
      t.clips.some(c => c.notes?.length && !rendered.has(midiKey(t, c)) && !(c.file && cache.has(c.file)));
    if (hasUnrenderedSf) {
      const entry = await getLiveSynth(t);
      if (entry) {
        attachLiveSynth(entry, input);
        starts.push(() => cleanups.push(startLiveMidiTrack(entry, t, from, when)));
      }
    }
    // order: effects, volume, pitch and tuning, then pan or surround routing
    const post = buildChain(ac, [
      ...(false ? [{ type: 'PitchShift', values: { semitones: t.pitch } }] : []),
      ...(false ? [{ type: 'A4Tuning', values: { setFrequency: t.tune } }] : [])
    ], vol, made);
    sendTo.forEach((node, i) => {
      if (!t.sends?.[i]) return;
      const send = ac.createGain(); send.gain.value = t.sends[i];
      if (master.buses[i].raw) { // before volume and pan; mute and solo still apply
        const mixSend = () => {
          send.gain.value = t.mute || (anyTrackSolo() && !trackIsSolo(t)) ? 0 : t.sends[i];
        };
        mixSend();
        mixers.push(mixSend);
        av.connect(send).connect(node);
      } else post.connect(send).connect(node);
    });
    const direct = ac.createGain();
    direct.gain.value = t.directOff ? 0 : 1;
    post.connect(direct);
    let apply;
    if ((t.mode === 'original' || t.mode === 'surround') && window.routeSurround) {
      vol.channelCountMode = 'max'; // keep the source channels
      apply = routeSurround(ac, t, direct, bus);
    } else if (t.mode === 'pair') {
      const two = ac.createGain(), s = ac.createChannelSplitter(2);
      two.channelCount = 2; two.channelCountMode = 'explicit';
      direct.connect(two).connect(s);
      const first = PAIRS[t.pair || 0][0];
      s.connect(bus, 0, first); s.connect(bus, 1, first + 1);
      apply = () => {};
    } else if (t.mode === 'pan') {
      const p = ac.createStereoPanner(), s = ac.createChannelSplitter(2);
      direct.connect(p).connect(s); s.connect(bus, 0, 0); s.connect(bus, 1, 1);
      apply = () => { if (!points(t, 'pan').length) p.pan.value = t.pan; };
      if (points(t, 'pan').length) starts.push(() => (reverse ? schedAutoReverse : schedAuto)(p.pan, points(t, 'pan'), from, when));
    } else {
      vol.channelCount = 1; vol.channelCountMode = 'explicit';
      const g = CH.map((_, i) => { const n = ac.createGain(); direct.connect(n).connect(bus, 0, i); return n; });
      apply = () => gains(t).forEach((v, i) => g[i].gain.value = v);
    }
    const mix = () => {
      apply();
      vol.gain.value = t.mute || (anyTrackSolo() && !trackIsSolo(t)) ? 0 : points(t, 'volume').length ? 1 : t.volume;
    };
    if (points(t, 'volume').length) starts.push(() => (reverse ? schedAutoReverse : schedAuto)(av.gain, points(t, 'volume'), from, when));
    mix(); mixers.push(mix);
    starts.push(() => { for (const c of t.clips) {
      const clipEnd = c.start + c.dur;
      if (reverse ? c.start >= from : clipEnd <= from) continue;
      const skip = reverse ? Math.max(0, clipEnd - from) : Math.max(0, from - c.start);
      const duration = c.dur - skip;
      if (duration <= 0) continue;
      const at = when + Math.max(0, reverse ? from - clipEnd : c.start - from);
      const playBuffer = buffer => reverse ? reverseBuffer(buffer) : buffer;
      const playOffset = buffer => reverse ? buffer.duration - c.offset - duration : c.offset + skip;
      if (c.notes && instrumentOf(t) !== 'osc') {
        const key = midiKey(t, c);
        const buf = rendered.get(key) || (c.file && cache.get(c.file));
        if (live && !buf) continue; // un-rendered clips play live via shared synth
        if (!buf) continue;
        const source = shifted(buf, 1, ratioOf(t));
        const s = ac.createBufferSource();
        s.buffer = playBuffer(source); s.connect(fadeGain(ac, c, input, at, skip, reverse));
        startSource(s, at, playOffset(source), duration); nodes.push(s);
      } else if (c.notes) {
        const lo = c.offset, hi = c.offset + duration;
        for (const n of c.notes) {
          if (n.t + n.d <= lo || n.t >= hi) continue;
          const noteStart = Math.max(lo, n.t), noteEnd = Math.min(hi, n.t + n.d);
          const a = at + (reverse ? hi - noteEnd : noteStart - lo);
          const z = at + (reverse ? hi - noteStart : noteEnd - lo);
          const o = ac.createOscillator(), e = ac.createGain(), peak = n.v * 0.25;
          const top = Math.min(a + t.attack, z);
          o.frequency.value = (t.tune || 440) * 2 ** ((t.pitch || 0) / 12) * 2 ** ((n.n - 69) / 12);
          e.gain.setValueAtTime(0, a);
          e.gain.linearRampToValueAtTime(peak, top);
          e.gain.setValueAtTime(peak, z);
          e.gain.linearRampToValueAtTime(0, z + t.release);
          e.connect(input);
          for (const l of layersOf(t).filter(l => l.on)) {
            const osc = ac.createOscillator(), g = ac.createGain();
            osc.type = l.wave; osc.frequency.value = o.frequency.value; osc.detune.value = l.detune; g.gain.value = l.level;
            osc.connect(g).connect(e); osc.start(a); osc.stop(z + t.release); nodes.push(osc);
          }
        }
      } else {
        const source = shifted(sourceOf(c), c.speed || 1, ratioOf(t) * speedPitchRatio(c));
        const s = ac.createBufferSource();
        s.buffer = playBuffer(source);
        const faded = fadeGain(ac, c, input, at, skip, reverse);
        if (!t.in || t.in === 'auto') s.connect(faded);
        else {
          const picks = t.in.split('-').map(n => n - 1);
          const split = ac.createChannelSplitter(8), join = ac.createChannelMerger(picks.length);
          s.connect(split); picks.forEach((ch, i) => split.connect(join, ch, i)); join.connect(faded);
        }
        startSource(s, at, playOffset(source), duration); nodes.push(s);
      }
    } });
  }
  await ready();
  for (const m of made.values()) await m.start();
  when = live ? ac.currentTime + 0.1 : 0;
  starts.forEach(f => f());
  mixers.push(...(ac.busMixers || []).splice(0));
  (ac.jobs || []).splice(0).forEach(f => f(from, when));
  if (points(master, 'volume').length && !(live && recorder)) (reverse ? schedAutoReverse : schedAuto)(ac.masterOut.gain, points(master, 'volume'), from, when);
  return { out: ac.masterOut, when, bus, nodes, cleanups, mixers, made, ready };
}

function parseMidi(b) {
  let p = 0;
  const u = n => { let v = 0; while (n--) v = v * 256 + b[p++]; return v; };
  const vlq = () => { let v = 0, c; do { c = b[p++]; v = v * 128 + (c & 127); } while (c & 128); return v; };
  if (b.toString('ascii', 0, 4) !== 'MThd') throw new Error('Not a MIDI file');
  p = 10; const count = u(2), div = u(2);
  if (div & 0x8000) throw new Error('SMPTE timed MIDI is not supported');
  p = 8 + b.readUInt32BE(4);
  const tempos = [[0, 500000]], parts = [], events = [];
  for (let k = 0; k < count; k++) {
    p += 4; const len = u(4), stop = p + len;
    let tick = 0, run = 0; const open = {}, notes = [], programs = {};
    while (p < stop) {
      tick += vlq();
      let s = b[p] & 128 ? b[p++] : run;
      if (s === 0xff) { const type = b[p++], l = vlq(); if (type === 0x51) tempos.push([tick, b.readUIntBE(p, 3)]); p += l; continue; }
      if (s === 0xf0 || s === 0xf7) { const l = vlq(); p += l; continue; }
      run = s; const hi = s >> 4, d1 = b[p++], d2 = hi === 12 || hi === 13 ? 0 : b[p++];
      if (hi === 12) {
        programs[s & 15] = d1;
        events.push({ tick, type: 'program', ch: s & 15, v: d1 });
      }
      if (hi === 14) events.push({ tick, type: 'pitch', ch: s & 15, v: (d2 << 7) | d1 });
      if (hi === 11) events.push({ tick, ch: s & 15, c: d1, v: d2 });
      if (hi !== 8 && hi !== 9) continue;
      const key = (s & 15) + ':' + d1;
      if (hi === 9 && d2) (open[key] ||= []).push({ on: tick, v: d2 / 127, ch: s & 15, p: programs[s & 15] || 0 });
      else { const n = open[key]?.shift(); if (n) notes.push({ ...n, off: tick, n: d1 }); }
    }
    p = stop; if (notes.length) parts.push(notes);
  }
  tempos.sort((a, b) => a[0] - b[0]);
  const sec = tick => {
    let s = 0, last = 0, us = 500000;
    for (const [at, t] of tempos) { if (at > tick) break; s += (at - last) * us; last = at; us = t; }
    return (s + (tick - last) * us) / div / 1e6;
  };
  parts.cc = () => events.map(e => e.type ? { t: sec(e.tick), type: e.type, ch: e.ch, v: e.v } : { t: sec(e.tick), ch: e.ch, c: e.c, v: e.v });
  const out = parts.map(x => x.map(n => ({ ch: n.ch, p: n.p, n: n.n, v: n.v, t: sec(n.on), d: sec(n.off) - sec(n.on) })));
  out.cc = parts.cc();
  return out;
}

let token = 0, reversePlayback = false, schedulingPlayback = false;
function free(p) {
  p.cleanups?.forEach(fn => { try { fn(); } catch {} });
  p.nodes.forEach(n => n.stop()); p.bus.disconnect(); p.out?.disconnect();
  p.made.forEach(({ fx }) => (fx.destroy || fx.dispose)?.call(fx));
}
function playLabel(on) { $('play').innerHTML = on ? '❚❚ Pause' : '▶ Play'; }
function stop() {
  token++; schedulingPlayback = false; playLabel(false);
  if (!playing) return;
  free(playing); playing = null;
}
async function play() {
  stop(); const mine = token;
  schedulingPlayback = true;
  try {
    await ctx.resume();
    if (reversePlayback && head <= 0) head = looping && range ? range[1] : end();
    else if (!reversePlayback && head >= end() && !recorder) head = 0;
    const from = head, me = await schedule(ctx, from, !multi, true);
    if (mine !== token) return free(me);
    playing = me; playLabel(true);
    requestAnimationFrame(function tick() {
      if (playing !== me) return;
      const elapsed = Math.max(0, ctx.currentTime - me.when);
      head = reversePlayback ? Math.max(0, from - elapsed) : from + elapsed;
      if (reversePlayback ? head <= 0 && !recorder : head >= end() && !recorder) {
        head = reversePlayback ? 0 : end();
        stop();
      }
      moveHead();
      if (playing) requestAnimationFrame(tick);
    });
  } finally {
    if (mine === token) schedulingPlayback = false;
  }
}
let _playEls = [], _lastStatusAt = 0;
function cachePlayEls() { _playEls = [...document.querySelectorAll('.play')]; }
function moveHead() {
  clock();
  const bp = $('barpos'); if (bp) bp.textContent = barLabel(head);
  const x = head * PX;
  if (!_playEls.length) cachePlayEls();
  for (let i = 0; i < _playEls.length; i++) _playEls[i].style.transform = `translateX(${x}px)`;
  const now = performance.now();
  if (now - _lastStatusAt > 100) { _lastStatusAt = now; status(); }
}
const remix = () => playing?.mixers.forEach(m => m());

// Downsampled min/max peak cache per AudioBuffer (256 samples per bucket)
const PEAK_BLOCK = 256;
const _peakCache = new WeakMap();
function getPeaks(buf) {
  let cached = _peakCache.get(buf);
  if (cached) return cached;
  cached = [];
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    const len = Math.ceil(d.length / PEAK_BLOCK);
    const mins = new Float32Array(len), maxs = new Float32Array(len);
    for (let b = 0; b < len; b++) {
      const s = b * PEAK_BLOCK, e = Math.min(d.length, s + PEAK_BLOCK);
      let lo = 1, hi = -1;
      for (let i = s; i < e; i++) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      mins[b] = lo; maxs[b] = hi;
    }
    cached.push({ mins, maxs, len });
  }
  _peakCache.set(buf, cached);
  return cached;
}

// Draws the visible part of a clip with horizontal overscan so small scrolls do zero redraws
const OVERSCAN = 320;
let _lastBufId = 0;
const _bufIds = new WeakMap();
const bufIdOf = b => { if (!b) return 0; let id = _bufIds.get(b); if (!id) { id = ++_lastBufId; _bufIds.set(b, id); } return id; };

function draw(el, c, force) {
  const view = $('stage');
  const cv = el.querySelector('canvas');
  if (!view || !cv) return;
  const clipLeft = c.start * PX, clipWidth = c.dur * PX;
  const visLeft = Math.max(0, view.scrollLeft - clipLeft);
  const visRight = Math.min(clipWidth, view.scrollLeft + view.clientWidth - clipLeft);
  if (visRight <= visLeft) {
    if (cv.width !== 0) { cv.width = 0; cv._key = ''; }
    return;
  }

  const hCss = el.clientHeight || 64, dpr = devicePixelRatio || 1;
  const isSpec = !c.notes && !!tracks.find(t => t.clips.includes(c))?.spectral;
  const buf = c.notes ? null : bufferOf(c);
  const key = `${bufIdOf(buf)}|${c.offset}|${c.dur}|${PX}|${hCss}|${dpr}|${isSpec ? 1 : 0}`;

  // Reuse the already-rendered overscan canvas if the visible range is still inside it
  if (!force && cv._key === key && visLeft >= cv._drawnLeft && visRight <= cv._drawnRight) return;

  const drawLeft = Math.max(0, visLeft - OVERSCAN);
  const drawRight = Math.min(clipWidth, visRight + OVERSCAN);
  const width = Math.max(1, drawRight - drawLeft);

  cv.width = Math.ceil(width * dpr);
  cv.height = Math.ceil(hCss * dpr);
  cv.style.left = drawLeft + 'px';
  cv.style.width = width + 'px';
  cv._key = key;
  cv._drawnLeft = drawLeft;
  cv._drawnRight = drawRight;

  if (isSpec && buf && typeof drawSpectrogram === 'function') {
    drawSpectrogram(cv, c, buf, drawLeft, dpr);
    return;
  }

  const g = cv.getContext('2d'), k = PX * dpr, t0 = c.offset + drawLeft / PX, H = cv.height;
  g.fillStyle = '#d5e9ff';
  g.beginPath();
  if (c.notes) {
    const noteH = Math.max(1, 2 * dpr);
    for (let i = 0; i < c.notes.length; i++) {
      const n = c.notes[i];
      const w = Math.min(n.d, c.offset + c.dur - n.t) * k;
      if (w <= 0) continue;
      const x = (n.t - t0) * k;
      if (x + w < 0 || x > cv.width) continue;
      g.rect(x, H * (1 - n.n / 128), Math.max(1, w), noteH);
    }
    g.fill();
    return;
  }
  if (!buf) return;
  const nCh = buf.numberOfChannels, lane = H / nCh, step = buf.sampleRate / k;
  const usePeaks = step >= PEAK_BLOCK / 2;
  const peaks = usePeaks ? getPeaks(buf) : null;
  const wPx = cv.width;
  for (let ch = 0; ch < nCh; ch++) {
    const mid = lane * (ch + 0.5), half = lane * 0.5;
    if (usePeaks) {
      const { mins, maxs, len } = peaks[ch];
      const bStep = step / PEAK_BLOCK;
      const bStart = t0 * buf.sampleRate / PEAK_BLOCK;
      for (let x = 0; x < wPx; x++) {
        const s = Math.max(0, Math.floor(bStart + x * bStep));
        const e = Math.min(len, Math.max(s + 1, Math.floor(bStart + (x + 1) * bStep)));
        if (s >= len) break;
        let lo = 1, hi = -1;
        for (let i = s; i < e; i++) { if (mins[i] < lo) lo = mins[i]; if (maxs[i] > hi) hi = maxs[i]; }
        if (hi >= lo) g.rect(x, mid - hi * half, 1, Math.max(1, (hi - lo) * half));
      }
    } else {
      const d = buf.getChannelData(ch);
      const sBase = t0 * buf.sampleRate;
      for (let x = 0; x < wPx; x++) {
        const s = Math.max(0, Math.floor(sBase + x * step));
        const e = Math.min(d.length, Math.max(s + 1, Math.floor(s + step) + 1));
        if (s >= d.length) break;
        let lo = 1, hi = -1;
        for (let i = s; i < e; i++) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi >= lo) g.rect(x, mid - hi * half, 1, Math.max(1, (hi - lo) * half));
      }
    }
  }
  g.fill();
}
let gridStep = () => { const { beat, bar } = tempo(); return [beat / 4, beat, bar, bar * 2, bar * 4, bar * 8, bar * 16].find(s => s * PX >= 45) || bar * 32; };
const rulerStep = gridStep;
function snapTime(time, skip) {
  if (!snap) return Math.max(0, time);
  const s = gridStep(), points = [Math.round(time / s) * s, head];
  for (const c of tracks.flatMap(t => t.clips)) if (c !== skip) points.push(c.start, c.start + c.dur);
  const best = points.reduce((a, b) => Math.abs(b - time) < Math.abs(a - time) ? b : a);
  return Math.max(0, Math.abs(best - time) * PX <= 8 ? best : time);
}
let _lastRulerKey = '';
function redraw(force = false) {
  const ruler = $('ruler'), view = $('stage');
  if (!ruler || !view) return;
  const s = rulerStep(), useBeats = (prefs().clockMode || 'timecode') === 'beats';
  const sl = view.scrollLeft, vw = view.clientWidth;
  const first = Math.max(0, Math.floor(sl / PX / s));
  const last = Math.ceil((sl + vw) / PX / s);
  const rulerKey = `${first}|${last}|${s}|${PX}|${useBeats ? 1 : 0}|${prefs().timecode || ''}|${prefs().timecodeOffset || 0}|${master.bpm || 120}|${master.sig || '4/4'}`;
  if (force || rulerKey !== _lastRulerKey) {
    _lastRulerKey = rulerKey;
    const frag = document.createDocumentFragment();
    const playEl = ruler.querySelector('.play');
    ruler.querySelectorAll('span').forEach(e => e.remove());
    for (let i = first; i <= last; i++) {
      const t = i * s;
      const mark = document.createElement('span');
      mark.style.left = t * PX + 'px';
      mark.textContent = useBeats ? barLabel(t) : (typeof timecode === 'function' ? timecode(t) : t.toFixed(1) + 's');
      frag.appendChild(mark);
    }
    ruler.appendChild(frag);
    if (playEl && !playEl.parentElement) ruler.prepend(playEl);
  }
  const clips = document.querySelectorAll('.clip');
  for (let i = 0; i < clips.length; i++) draw(clips[i], clips[i].clip, force);
}
// restart playback so edits are heard without pressing Play again
const refresh = () => { if (playing) run(play)(); };
function zoom(factor, x = $('stage').clientWidth / 2) {
  const view = $('stage'), time = Math.max(0, view.scrollLeft + x - 200) / PX;
  PX = Math.max(5, Math.min(800, PX * factor));
  render();
  view.scrollLeft = time * PX - x + 200;
  redraw();
}
function trim(e, el, c, side) {
  e.stopPropagation();
  const grip = e.target, x = e.clientX, { start, offset, dur } = c;
  const length = c.notes ? Infinity : bufferOf(c).duration;
  let changed = false;
  sel = c; grip.setPointerCapture(e.pointerId);
  grip.onpointermove = v => {
    const delta = (v.clientX - x) / PX;
    if (side === 'l') {
      const d = Math.max(-Math.min(offset, start), Math.min(dur - 0.05, snapTime(start + delta, c) - start));
      c.start = start + d; c.offset = offset + d; c.dur = dur - d;
    } else {
      const end = snapTime(start + dur + delta, c);
      c.dur = Math.max(0.05, Math.min(length - offset, end - start));
    }
    changed = true;
    el.style.left = c.start * PX + 'px'; el.style.width = c.dur * PX + 'px';
    draw(el, c);
  };
  grip.onpointerup = v => { v.stopPropagation(); grip.onpointermove = null; render(); if (changed) refresh(); };
}
function render() {
  const wrap = $('stage'), width = Math.max(6000, end() * PX + 1000) + 'px';
  const keep = [wrap.scrollLeft, wrap.scrollTop];
  wrap.innerHTML = `<div id="ruler" style="width:${width}"><div class="play"></div></div>`;
  const ruler = $('ruler');
  ruler.onpointerdown = e => {
    const was = !!playing; stop(); ruler.setPointerCapture(e.pointerId);
    const seek = v => { head = snapTime((v.clientX - ruler.getBoundingClientRect().left) / PX); moveHead(); };
    seek(e); ruler.onpointermove = seek;
    ruler.onpointerup = () => { ruler.onpointermove = null; if (was) run(play)(); };
  };
  tracks.forEach((t, i) => {
    const row = document.createElement('div');
    row.className = 'track' + (i === cur ? ' cur' : '');
    row.innerHTML = `<div class="head"><b></b><button class="${t.mute ? 'on' : ''}">M</button> <button class="${t.solo ? 'on' : ''}">S</button></div><div class="lane" style="width:${width}"><div class="play"></div></div>`;
    const [h, lane] = row.children, [m, s] = h.querySelectorAll('button');
    h.querySelector('b').textContent = t.name || `Track ${i + 1}`;
    h.style.boxShadow = `inset ${i === cur ? 6 : 3}px 0 ${t.color || '#34495e'}`;
    const x = h.appendChild(document.createElement('button'));
    x.className = 'deltrack'; x.textContent = '×'; x.title = 'Delete track';
    x.onclick = e => { e.stopPropagation(); if (!t.clips.length || confirm('Delete this track and its clips?')) removeTrack(i); };
    const auto = h.appendChild(document.createElement('button'));
    auto.textContent = 'A'; auto.title = 'Show/hide added automation lanes'; auto.className = t.lane ? 'on' : '';
    auto.onclick = e => { e.stopPropagation(); t.lane = !t.lane ? 'volume' : t.lane === 'volume' ? 'pan' : ''; render(); };
    h.onclick = e => { cur = i; masterView = false; busView = -1; if (e.target === m) t.mute = !t.mute; if (e.target === s) t.solo = !t.solo; remix(); render(); };
    lane.onpointerdown = e => { if (e.target !== lane) return; const was = playing; stop(); cur = i; head = snapTime(e.offsetX / PX); render(); if (was) play(); };
    for (const c of t.clips) {
      const el = document.createElement('div');
      el.className = 'clip' + (picked.has(c) ? ' sel' : '');
      el.style.cssText = `left:${c.start * PX}px;width:${c.dur * PX}px`;
      el.innerHTML = '<canvas></canvas><div class="name"></div>';
      el.lastChild.textContent = c.name;
      el.clip = c;
      el.style.background = t.color || '#34495e';
      for (const side of ['l', 'r']) {
        const grip = document.createElement('div');
        grip.className = 'trim ' + side;
        grip.onpointerdown = e => trim(e, el, c, side);
        el.appendChild(grip);
      }
      el.onpointerdown = e => {
        const extra = e.ctrlKey || e.metaKey || e.shiftKey;
        if (extra) { picked.has(c) ? picked.delete(c) : picked.add(c); } else if (!picked.has(c)) { picked.clear(); picked.add(c); }
        sel = c; cur = i; paintSelection();
        const group = chosen().filter(o => o !== c).map(o => [o, o.start]); el.setPointerCapture(e.pointerId);
        const x = e.clientX, start = c.start;
        el.onpointermove = v => {
          const raw = start + (v.clientX - x) / PX;
          const a = snapTime(raw, c), b = snapTime(raw + c.dur, c) - c.dur;
          c.start = Math.max(0, a !== Math.max(0, raw) ? a : b);
          const shift = Math.max(c.start - start, -Math.min(start, ...group.map(g => g[1])));
          c.start = start + shift;
          group.forEach(([o, s]) => o.start = s + shift);
          document.querySelectorAll('.clip').forEach(x => { x.style.left = x.clip.start * PX + 'px'; });
          draw(el, c);
        };
        el.onpointerup = () => { el.onpointermove = null; const moved = c.start !== start; render(); if (moved) refresh(); };
      };
      lane.appendChild(el);
    }
    wrap.appendChild(row);
    if (t.lane) wrap.appendChild(autoRow(t, width));
  });
  panel(); rack(); [wrap.scrollLeft, wrap.scrollTop] = keep; redraw(); moveHead();
}

function panel() {
  if (!propsOpen) return;
  const t = tracks[cur];
  if (!t) { $('side').innerHTML = ''; return; }
  const kind = trackKind(t), meta = KIND_META[kind];
  const slider = (k, label, min, max) => `<label>${label}<input type="range" data-k="${k}" min="${min}" max="${max}" step="0.01" value="${t[k]}"></label>`;
  const select = (k, label, list) => `<label>${label} <select data-k="${k}">${list.map(([v, n]) => `<option value="${v}" ${t[k] == v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
  t.pitch ??= 0; t.tune ??= 440;
  const routingChoices = kind === 'mono'
    ? [['pan', 'Stereo pan'], ['surround', 'Surround panner'], ['specific', 'Specific channel'], ['pair', '2 channels to a pair']]
    : kind === 'multi'
    ? [['original', 'Original (1 to 1)'], ['surround', 'Surround panner'], ['pan', 'Stereo pan'], ['pair', '2 channels to a pair'], ['specific', 'Specific channel']]
    : [['pan', 'Stereo pan'], ['surround', 'Surround panner'], ['pair', '2 channels to a pair'], ['specific', 'Specific channel'], ['original', 'Original (1 to 1)']];
  $('side').innerHTML = `<details open>${summary('track', `${meta.label} Track Settings`)}
    <div class="field"><input type="text" id="tname" placeholder="Track ${cur + 1}"><input type="color" id="tcolor"></div>
    ${kind === 'midi' ? '' : `<label>Input routing <select id="tin"></select></label><small id="chinfo"></small>`}
    <label>Tuning (A4) <output style="float:right">${t.tune} Hz</output><input type="range" data-k="tune" data-unit="Hz" min="415" max="465" step="1" value="${t.tune}"></label></details><details open>${summary('output', `Output, Track ${cur + 1}`)}${slider('volume', 'Volume', 0, 1.5)}
    ${select('mode', 'Routing', routingChoices)}
    ${t.mode === 'pan' ? slider('pan', 'Pan', -1, 1) : ''}
    ${t.mode === 'pair' ? select('pair', 'Pair', PAIRS.map((p, i) => [i, p[1]])) : ''}
    ${t.mode === 'specific' ? select('out', 'Channel', CH.map((n, i) => [i, n])) : ''}
    ${t.mode === 'surround' ? `<div id="pad">${POS.map((p, i) => p ? `<span style="left:${50 + p[0] * 32}%;top:${50 - p[1] * 32}%">${CH[i]}</span>` : '').join('')}<div id="dot"></div></div>${slider('lfe', 'LFE send', 0, 1)}` : ''}
    </details>${kind === 'midi' || t.clips.some(c => c.notes) ? `<details open>${summary('instrument', 'Instrument (MIDI)')}
    ${select('wave', 'Wave', ['sine', 'square', 'sawtooth', 'triangle'].map(w => [w, w]))}
    ${slider('attack', 'Attack', 0.005, 1)}${slider('release', 'Release', 0.01, 2)}</details>` : ''}`;
  $('side').querySelectorAll('[data-k]').forEach(el => el.oninput = () => {
    const k = el.dataset.k;
    t[k] = k === 'mode' || k === 'wave' ? el.value : Number(el.value);
    if (k === 'volume' || k === 'pan') {
      if (typeof upsertAutoPoint === 'function') upsertAutoPoint(t, k, t[k]);
      if (typeof syncTrackHeader === 'function') syncTrackHeader(cur);
    }
    if (k === 'mode' || k === 'pair' || k === 'wave' || k === 'attack' || k === 'release') { const was = playing; stop(); if (k === 'mode') panel(); if (was) play(); }
    else if (k === 'tune') el.previousElementSibling.textContent = t[k] + ' ' + el.dataset.unit;
    else remix();
  });
  $('side').querySelectorAll('[data-k=tune]').forEach(el => el.onchange = refresh);
  if ($('tin')) {
    const count = Math.max(0, ...t.clips.filter(c => c.file && cache.has(c.file)).map(c => cache.get(c.file).numberOfChannels));
    $('chinfo').textContent = count ? `Source has ${count} channel(s)` : `Expects ${meta.label.toLowerCase()} audio (${meta.channels} ch)`;
    for (const v of ['auto', '1-2', '5-6', '7-8', '1', '2', '3', '4', '5', '6', '7', '8']) {
      const label = v === 'auto' ? 'All channels' : (v.includes('-') ? 'Stereo ' : 'Mono ') + v;
      const o = new Option(label, v);
      o.disabled = v !== 'auto' && count > 0 && Number(v.split('-').pop()) > count;
      $('tin').add(o);
    }
    $('tin').value = t.in || 'auto';
    $('tin').onchange = e => { t.in = e.target.value; refresh(); };
  }
  $('tname').value = t.name || ''; $('tname').onchange = e => { t.name = e.target.value.trim(); render(); };
  $('tcolor').value = t.color || '#34495e'; $('tcolor').onchange = e => { t.color = e.target.value; render(); };
  sendsPanel(t);
  if (kind === 'midi' || t.clips.some(c => c.notes)) instrumentPanel(t);
  window.surroundPanel?.(t);
  if (typeof paintDb === 'function') paintDb($('side'));
  const pad = $('pad');
  if (!pad || pad.classList.contains('radar')) return;
  const dot = () => { $('dot').style.left = 50 + t.x * 50 + '%'; $('dot').style.top = 50 - t.y * 50 + '%'; };
  const move = e => {
    const r = pad.getBoundingClientRect(), clamp = v => Math.max(-1, Math.min(1, v));
    t.x = clamp((e.clientX - r.left) / r.width * 2 - 1); t.y = clamp(1 - (e.clientY - r.top) / r.height * 2);
    if (typeof upsertAutoPoint === 'function') { upsertAutoPoint(t, 'x', t.x); upsertAutoPoint(t, 'y', t.y); }
    dot(); remix();
  };
  pad.onpointerdown = e => { pad.setPointerCapture(e.pointerId); move(e); pad.onpointermove = move; };
  pad.onpointerup = () => pad.onpointermove = null;
  dot();
}

const pick = (name, extensions) => ipcRenderer.invoke('open', { properties: ['openFile'], filters: [{ name, extensions }] });

async function importAudio() {
  const r = await pick('Audio', ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'webm', 'aac', 'opus', 'aiff', 'aif', 'aifc', 'caf', 'alac', 'wma', 'mp4', '3gp', 'amr', 'ac3', 'dts', 'dsd', 'pcm']);
  if (r.canceled) return;
  const file = r.filePaths[0]; await getBuffer(file);
  if (!tracks[cur]) tracks[cur = 0] = newTrack('stereo');
  tracks[cur].clips.push({ file, name: path.basename(file), start: head, offset: 0, dur: cache.get(file).duration });
  render(); refresh();
}
async function importMidi() {
  const r = await pick('MIDI', ['mid', 'midi']);
  if (r.canceled) return;
  const name = path.basename(r.filePaths[0]);
  for (const notes of parseMidi(await fs.promises.readFile(r.filePaths[0]))) {
    const t = newTrack('midi');
    t.clips.push({ notes, name, start: head, offset: 0, dur: notes.reduce((m, n) => Math.max(m, n.t + n.d), 0) });
    cur = tracks.push(t) - 1;
  }
  render(); refresh();
}

function toWav(buf) {
  const data = [buf.getChannelData(0), buf.getChannelData(1)], size = buf.length * 4, o = Buffer.alloc(44 + size);
  o.write('RIFF'); o.writeUInt32LE(36 + size, 4); o.write('WAVEfmt ', 8); o.writeUInt32LE(16, 16);
  o.writeUInt16LE(1, 20); o.writeUInt16LE(2, 22); o.writeUInt32LE(buf.sampleRate, 24); o.writeUInt32LE(buf.sampleRate * 4, 28);
  o.writeUInt16LE(4, 32); o.writeUInt16LE(16, 34); o.write('data', 36); o.writeUInt32LE(size, 40);
  let p = 44;
  for (let i = 0; i < buf.length; i++) for (const d of data) { o.writeInt16LE(Math.round(Math.max(-1, Math.min(1, d[i])) * 32767), p); p += 2; }
  return o;
}

async function exportMix() {
  if (!end()) throw new Error('Import something first.');
  const choice = await askExport();
  if (!choice) return;
  const f = choice.ext;
  const r = await ipcRenderer.invoke('save', { defaultPath: 'mix.' + f, filters: [{ name: f.toUpperCase(), extensions: [f] }] });
  if (r.canceled) return;
  status('Rendering...'); $('busy').hidden = false;
  const tail = Math.max(0, ...tracks.map(t => t.release)) + (tracks.some(t => t.fx?.length) || master.fx.length || master.buses?.some(b => b.fx.length) ? 4 : 0);
  const off = new OfflineAudioContext(2, Math.ceil((end() + tail) * ctx.sampleRate), ctx.sampleRate);
  await schedule(off, 0, true, false);
  const wav = toWav(await off.startRendering());
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mt-')), tmp = path.join(dir, 'mix.wav');
  try {
    await fs.promises.writeFile(tmp, wav);
    await new Promise((ok, no) => execFile(ffmpeg, ['-y', '-i', tmp, ...choice.args, r.filePath], err => err ? no(err) : ok()));
  } finally { await fs.promises.rm(dir, { recursive: true, force: true }); }
  snack('Export done');
  status('Exported ' + r.filePath);
}

function split() {
  const t = tracks.find(t => t.clips.includes(sel)), cut = sel ? head - sel.start : 0;
  if (!t || cut <= 0 || cut >= sel.dur) return;
  t.clips.push({ ...sel, start: head, offset: sel.offset + cut, dur: sel.dur - cut, fadeIn: 0 });
  sel.fadeOut = 0; sel.dur = cut; render(); refresh();
}
function del() { if (!picked.size) return; tracks.forEach(t => t.clips = t.clips.filter(c => !picked.has(c))); picked.clear(); sel = null; render(); refresh(); }

const run = f => () => Promise.resolve(f()).catch(e => status('Error: ' + e.message));
const actions = { zin: () => zoom(1.5), zout: () => zoom(1 / 1.5), snap: () => { snap = !snap; $('snap').classList.toggle('on', snap); }, add: () => { stop(); cur = tracks.push(newTrack()) - 1; render(); }, audio: importAudio, midi: importMidi,
  play, stop, split, del, open, save: () => save(false), export: () => exportMix().finally(() => $('busy').hidden = true) };
for (const [id, f] of Object.entries(actions)) $(id).onclick = run(f);
const EQ_FILTER_TYPES = [['peaking', 'Bell'], ['lowshelf', 'Low shelf'], ['highshelf', 'High shelf'], ['lowpass', 'Low-pass'], ['highpass', 'High-pass'], ['notch', 'Notch']];
let activeParametricEQEditors = [];
function parametricEQControls(item) {
  item.values ||= {};
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const sourceBands = Array.isArray(item.values.bands) ? item.values.bands.slice(0, 12) : PARAMETRIC_DEFAULT_BANDS.map((band, i) => ({
    ...band, frequency: item.values['f' + i] ?? band.frequency, gain: item.values['g' + i] ?? band.gain, q: item.values['q' + i] ?? band.q
  }));
  const bands = sourceBands.map(band => ({
    ...band,
    type: PARAMETRIC_FILTER_TYPES.has(band.type) ? band.type : 'peaking',
    frequency: clamp(Number(band.frequency) || 1000, 20, 20000),
    gain: clamp(Number(band.gain) || 0, -18, 18),
    q: clamp(Number(band.q) || 1, 0.1, 10)
  }));
  let selected = 0, dragging = false;
  const root = document.createElement('div');
  root.className = 'peq-editor';
  root.innerHTML = `<canvas class="peq-graph" aria-label="Parametric EQ frequency response; drag a band point to change frequency and gain"></canvas>
    <div class="peq-actions"><select data-band-select aria-label="Selected EQ band"></select><button type="button" data-add-band>Add band</button><button type="button" data-remove-band>Remove band</button></div>
    <label>Filter type<select data-band-type>${EQ_FILTER_TYPES.map(([value, name]) => `<option value="${value}">${name}</option>`).join('')}</select></label>
    <label>Frequency <output data-frequency-output></output><input type="range" data-frequency min="0" max="1000" step="1"></label>
    <label>Gain <output data-gain-output></output><input type="range" data-gain min="-18" max="18" step="0.1"></label>
    <label>Q <output data-q-output></output><input type="range" data-q min="0.1" max="10" step="0.01"></label>`;
  const canvas = root.querySelector('.peq-graph'), g = canvas.getContext('2d');
  const bandSelect = root.querySelector('[data-band-select]');
  const typeSelect = root.querySelector('[data-band-type]');
  const frequencyInput = root.querySelector('[data-frequency]');
  const gainInput = root.querySelector('[data-gain]');
  const qInput = root.querySelector('[data-q]');
  const frequencyOutput = root.querySelector('[data-frequency-output]');
  const gainOutput = root.querySelector('[data-gain-output]');
  const qOutput = root.querySelector('[data-q-output]');
  const addButton = root.querySelector('[data-add-band]');
  const removeButton = root.querySelector('[data-remove-band]');
  const frequencies = Float32Array.from({ length: 256 }, (_, i) => 20 * Math.pow(1000, i / 255));
  const magnitudes = new Float32Array(frequencies.length), phases = new Float32Array(frequencies.length);
  const response = new Float32Array(frequencies.length), filters = [];
  let graphColors;
  const freqToX = (v, left, width) => left + Math.log(v / 20) / Math.log(1000) * width;
  const xToFreq = (x, left, width) => 20 * Math.pow(1000, clamp((x - left) / width, 0, 1));
  const gainToY = (v, top, height) => top + (18 - v) / 36 * height;
  const yToGain = (y, top, height) => clamp(18 - (y - top) / height * 36, -18, 18);
  const formatFrequency = value => value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)} kHz` : `${Math.round(value)} Hz`;
  const persist = () => { item.values.bands = bands.map(band => ({ ...band })); };
  const liveFX = () => playing?.made.get(item)?.fx;
  const updateControls = () => {
    const band = bands[selected];
    if (bandSelect.options.length !== bands.length) {
      bandSelect.innerHTML = bands.map((_, i) => `<option value="${i}">Band ${i + 1}</option>`).join('');
    }
    bandSelect.value = String(selected);
    typeSelect.value = band.type;
    frequencyInput.value = String(Math.round(Math.log(band.frequency / 20) / Math.log(1000) * 1000));
    gainInput.value = String(band.gain);
    qInput.value = String(band.q);
    frequencyOutput.textContent = formatFrequency(band.frequency);
    gainOutput.textContent = `${band.gain.toFixed(1)} dB`;
    qOutput.textContent = band.q.toFixed(2);
    gainInput.disabled = ['lowpass', 'highpass', 'notch'].includes(band.type);
    addButton.disabled = bands.length >= 12;
    removeButton.disabled = bands.length <= 1;
  };
  const setBandValue = (key, value, redraw = true) => {
    const band = bands[selected];
    if (key === 'frequency') band.frequency = clamp(value, 20, 20000);
    else if (key === 'gain') band.gain = clamp(value, -18, 18);
    else if (key === 'q') band.q = clamp(value, 0.1, 10);
    else if (key === 'type') band.type = value;
    persist();
    liveFX()?.setBand(selected, key, band[key]);
    if (redraw) { updateControls(); draw(); }
  };
  function draw() {
    const rect = canvas.getBoundingClientRect(), width = rect.width, height = rect.height;
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const left = 34, right = 8, top = 8, bottom = 20, plotW = width - left - right, plotH = height - top - bottom;
    if (!graphColors) {
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style.cssText = 'position:fixed;visibility:hidden;color:var(--accent)';
      graphColors = { text: getComputedStyle(canvas).color || '#ddd', accent: getComputedStyle(probe).color || '#7aa2ff' };
      probe.remove();
    }
    const { text, accent } = graphColors;
    g.clearRect(0, 0, width, height);
    g.font = '10px sans-serif'; g.textBaseline = 'middle';
    for (const db of [-18, -12, -6, 0, 6, 12, 18]) {
      const y = gainToY(db, top, plotH);
      g.beginPath(); g.globalAlpha = db === 0 ? 0.55 : 0.18; g.strokeStyle = text; g.moveTo(left, y); g.lineTo(left + plotW, y); g.stroke(); g.globalAlpha = 1;
      g.fillStyle = text; g.textAlign = 'right'; g.fillText(String(db), left - 5, y);
    }
    for (const [frequency, label] of [[20, '20'], [100, '100'], [1000, '1k'], [10000, '10k'], [20000, '20k']]) {
      const x = freqToX(frequency, left, plotW);
      g.beginPath(); g.globalAlpha = 0.18; g.strokeStyle = text; g.moveTo(x, top); g.lineTo(x, top + plotH); g.stroke(); g.globalAlpha = 1;
      g.fillStyle = text; g.textAlign = frequency === 20 ? 'left' : frequency === 20000 ? 'right' : 'center'; g.fillText(label, x, height - 9);
    }
    response.fill(0);
    bands.forEach((band, i) => {
      const filter = filters[i] ||= ctx.createBiquadFilter();
      filter.type = band.type; filter.frequency.value = band.frequency; filter.gain.value = band.gain; filter.Q.value = band.q;
      filter.getFrequencyResponse(frequencies, magnitudes, phases);
      for (let j = 0; j < response.length; j++) response[j] += 20 * Math.log10(Math.max(magnitudes[j], 1e-8));
    });
    g.beginPath();
    response.forEach((db, i) => {
      const x = left + i / (response.length - 1) * plotW, y = gainToY(clamp(db, -18, 18), top, plotH);
      if (!i) g.moveTo(x, y); else g.lineTo(x, y);
    });
    g.strokeStyle = accent; g.lineWidth = 2; g.stroke();
    bands.forEach((band, i) => {
      const x = freqToX(band.frequency, left, plotW), y = gainToY(band.gain, top, plotH);
      g.beginPath(); g.arc(x, y, i === selected ? 6 : 4, 0, Math.PI * 2);
      g.fillStyle = i === selected ? accent : text; g.fill();
      g.lineWidth = 1.5; g.strokeStyle = text; g.stroke();
    });
  }
  const pointerPosition = event => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  canvas.onpointerdown = event => {
    const { x, y } = pointerPosition(event), width = canvas.clientWidth, height = canvas.clientHeight;
    const left = 34, top = 8, plotW = width - 42, plotH = height - 28;
    let nearest = -1, distance = 20;
    bands.forEach((band, i) => {
      const d = Math.hypot(freqToX(band.frequency, left, plotW) - x, gainToY(band.gain, top, plotH) - y);
      if (d < distance) { nearest = i; distance = d; }
    });
    if (nearest < 0) return;
    selected = nearest; dragging = true; canvas.setPointerCapture(event.pointerId);
    updateControls(); draw(); event.preventDefault();
  };
  canvas.onpointermove = event => {
    if (!dragging) return;
    const { x, y } = pointerPosition(event), left = 34, top = 8, plotW = canvas.clientWidth - 42, plotH = canvas.clientHeight - 28;
    setBandValue('frequency', xToFreq(x, left, plotW), false);
    setBandValue('gain', yToGain(y, top, plotH), false);
    updateControls(); draw();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { dragging = false; };
  bandSelect.onchange = () => { selected = Number(bandSelect.value); updateControls(); draw(); };
  typeSelect.onchange = () => setBandValue('type', typeSelect.value);
  frequencyInput.oninput = () => setBandValue('frequency', xToFreq(Number(frequencyInput.value), 0, 1000));
  gainInput.oninput = () => setBandValue('gain', Number(gainInput.value));
  qInput.oninput = () => setBandValue('q', Number(qInput.value));
  addButton.onclick = () => {
    if (bands.length >= 12) return;
    bands.push({ type: 'peaking', frequency: 1000, gain: 0, q: 1 });
    selected = bands.length - 1; persist(); liveFX()?.setBands(item.values.bands); updateControls(); draw();
  };
  removeButton.onclick = () => {
    if (bands.length <= 1) return;
    bands.splice(selected, 1); selected = Math.min(selected, bands.length - 1);
    persist(); liveFX()?.setBands(item.values.bands); updateControls(); draw();
  };
  updateControls();
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  return { element: root, draw, dispose: () => observer.disconnect() };
}
function rack() {
  activeParametricEQEditors.forEach(editor => editor.dispose());
  activeParametricEQEditors = [];
  renderBuses();
  const t = busView >= 0 ? master.buses[busView] : masterView ? master : tracks[cur], box = $('rack');
  if (!t) { box.innerHTML = ''; return; }
  t.fx ||= [];
  const effectName = name => FX_LABELS[name] || (name === 'NoiseGate' ? 'Noise Gate' : name === 'Equalizer' ? 'Graphic EQ' : name === 'ParametricEQ' ? 'Parametric EQ' : name === 'Resampler' ? 'TrueAir' : name);
  const groupedFx = [
    ['Sound Effects Studio Exclusives', ['Virtualizer', 'ReverseStereo', 'Compressor', 'Cutoff', 'Reverb', 'Echo', 'Chorus', 'Flanger', 'Phaser', 'Bitcrusher', 'PitchShift', 'NoiseReduction']],
    ['TrueSurround Exclusives', ['TrueAtmo', 'TrueSound', 'Resampler']],
    ['Dynamics & levels', ['Gain', 'Imbalance', 'Limiter', 'NoiseGate', 'Saturate', 'Distortion', 'RemoveDCOffset']],
    ['Frequency', ['ParametricEQ', 'Equalizer', 'Bass', 'Mid', 'Treble']],
    ['Stereo & spatial', ['Balance', 'StereoWidener', 'StereoImager', 'MidSideEQ', 'MidSideCompressor', 'SideEnhancer', 'StereoRotator', 'HaasDelay', 'Crossfeed', 'BinauralPanner', 'PhaseRotator', 'StereoCorrelation']],
    ['Modulation & movement', ['VHS', 'Detune', 'Radio', 'Vocoder', 'Tremolo', 'Vibrato', 'RingModulator', 'FrequencyShifter', 'RotarySpeaker', 'AutoPan', 'LeslieSimulator']]
  ];
  const groupedTypes = new Set(groupedFx.flatMap(([, types]) => types));
  const options = Object.keys(FX).filter(n => n !== 'A4Tuning' && !groupedTypes.has(n))
    .map(n => `<option value="${n}">${effectName(n)}</option>`).join('');
  const sections = groupedFx.map(([label, types]) =>
    `<optgroup label="${label}">${types.filter(n => FX[n]).map(n => `<option value="${n}">${effectName(n)}</option>`).join('')}</optgroup>`).join('');
  box.innerHTML = `<h4>Effects, ${busView >= 0 ? 'FX ' + (busView + 1) : masterView ? 'Master' : 'track ' + (cur + 1)}</h4><select id="addfx"><option value="">Add effect…</option>${sections}<optgroup label="Other">${options}</optgroup></select>`;
  const restart = () => { const was = playing; stop(); rack(); if (was) run(play)(); };
  $('addfx').onchange = e => { t.fx.push({ type: e.target.value, values: {} }); restart(); };
  t.fx.forEach((item, i) => {
    const d = document.createElement('details');
    d.open = true;
    const eqEditor = item.type === 'ParametricEQ' ? parametricEQControls(item) : null;
    d.innerHTML = `${summary('effect', effectName(item.type))}`;
    if (eqEditor) {
      d.appendChild(eqEditor.element);
      activeParametricEQEditors.push(eqEditor);
    } else d.insertAdjacentHTML('beforeend', FX[item.type][2].map(([k, label, min, max, def, unit]) => {
      const v = item.values?.[k] ?? def;
      if (unit === 'shape') return `${label}<div class="shapes">${SHAPES.map((n, s) => `<button data-shape="${s}" title="${n}" class="${s === v ? 'on' : ''}"><svg viewBox="0 0 28 18"><path d="${SHAPE_PATHS[s]}"/></svg></button>`).join('')}</div>`;
      if (unit === 'bool') return `<label>${label}<input type="checkbox" class="switch" data-k="${k}" ${v ? 'checked' : ''}></label>`;
      return `<label>${label}<output style="float:right">${formatParam(v, unit)}</output><input type="range" data-k="${k}" data-unit="${unit || ''}" min="${min}" max="${max}" step="${stepFor(k, min, max)}" value="${v}"></label>`;
    }).join(''));
    d.insertAdjacentHTML('beforeend', `<button type="button" data-remove-effect>${icon('del')} Remove</button>`);
    d.querySelectorAll('input[type=range][data-k]').forEach(el => el.oninput = () => {
      item.values[el.dataset.k] = Number(el.value);
      el.previousElementSibling.textContent = formatParam(Number(el.value), el.dataset.unit);
      const live = playing?.made.get(item);
      if (live) setParam(live.fx, el.dataset.k, Number(el.value));
    });
    d.querySelectorAll('input[type=checkbox][data-k]').forEach(el => el.onchange = () => {
      item.values[el.dataset.k] = +el.checked;
      const live = playing?.made.get(item);
      if (live) setParam(live.fx, el.dataset.k, +el.checked);
    });
    d.querySelectorAll('[data-shape]').forEach(b => b.onclick = () => {
      item.values.setShape = Number(b.dataset.shape);
      d.querySelectorAll('[data-shape]').forEach(x => x.classList.toggle('on', x === b));
      const live = playing?.made.get(item);
      if (live) setParam(live.fx, 'setShape', item.values.setShape);
    });
    d.querySelector('[data-remove-effect]').onclick = () => { t.fx.splice(i, 1); restart(); };
    // bypass switch
    d.querySelector('summary').insertAdjacentHTML('afterend', `<label>Bypass<input type="checkbox" class="switch" data-bypass ${item.bypass ? 'checked' : ''}></label>`);
    d.querySelector('[data-bypass]').onchange = e => { item.bypass = e.target.checked; restart(); };
    // drag an effect by its title to change the processing order
    const title = d.querySelector('summary');
    title.draggable = true; title.style.cursor = 'grab'; title.title = 'Drag to reorder';
    title.ondragstart = e => { e.dataTransfer.setData('text/fx-index', String(i)); e.dataTransfer.effectAllowed = 'move'; };
    const isFx = e => e.dataTransfer.types.includes('text/fx-index');
    d.ondragover = e => { if (!isFx(e)) return; e.preventDefault(); e.stopPropagation(); d.style.outline = '1px dashed var(--accent, #7af)'; };
    d.ondragleave = () => d.style.outline = '';
    d.ondrop = e => {
      if (!isFx(e)) return;
      e.preventDefault(); e.stopPropagation(); d.style.outline = '';
      const from = Number(e.dataTransfer.getData('text/fx-index'));
      if (from === i || !t.fx[from]) return;
      t.fx.splice(i, 0, ...t.fx.splice(from, 1));
      restart();
    };
    box.appendChild(d);
    eqEditor?.draw();
  });
  if (typeof decorateRackPresets === 'function') decorateRackPresets(t, box);
  if (typeof paintDb === 'function') paintDb(box);
}
// Play/Pause keeps the playhead where it is; Stop returns to the start
actions.toggle = () => playing || schedulingPlayback ? stop() : play();
$('play').onclick = () => run(actions.toggle)();
$('reverse').onclick = () => run(toggleReversePlayback)();
$('stop').onclick = () => { stop(); head = 0; moveHead(); };
function toggleReversePlayback() {
  const wasPlaying = !!playing || schedulingPlayback;
  reversePlayback = !reversePlayback;
  $('reverse').classList.toggle('on', reversePlayback);
  $('reverse').setAttribute('aria-pressed', String(reversePlayback));
  $('reverse').title = reversePlayback ? 'Reverse playback enabled; click for forward' : 'Reverse playback disabled; click for reverse';
  if (wasPlaying) { stop(); run(play)(); }
}
const KEYS = { 'mod+KeyO': 'open', 'mod+Comma': 'settings', KeyR: 'record', 'mod+shift+KeyS': 'saveas', 'mod+KeyC': 'copy', 'mod+KeyV': 'paste', 'mod+KeyS': 'save', 'mod+KeyI': 'audio', 'mod+KeyM': 'midi', 'mod+KeyE': 'export', 'mod+KeyT': 'add',
  'mod+Equal': 'zin', 'mod+Minus': 'zout', Space: 'toggle', Enter: 'stop', KeyS: 'split', Delete: 'del', KeyN: 'snap' };
const extraCommands = { settings: () => ipcRenderer.send('open-settings'), toggle: () => actions.toggle(), 'reverse-playback': toggleReversePlayback, saveas: () => save(true), copy, paste };
const command = id => extraCommands[id] ? run(extraCommands[id])() : $(id)?.click();
window.onkeydown = e => {
  if (e.target.matches('textarea, select, input:not([type=range]):not([type=checkbox])') || document.querySelector('dialog[open], #roll')) return;
  const id = KEYS[(e.ctrlKey || e.metaKey ? 'mod+' : '') + (e.shiftKey ? 'shift+' : '') + e.code];
  if (!id) return;
  e.preventDefault();
  if (!e.repeat) command(id);
};
ipcRenderer.on('menu', (e, id) => command(id));
render();

let _scrollRaf = false, _lastScrollLeft = -1;
$('stage').addEventListener('scroll', () => {
  const sl = $('stage').scrollLeft;
  // Vertical-only scrolling never changes ruler or clip waveforms!
  if (sl === _lastScrollLeft) return;
  _lastScrollLeft = sl;
  if (_scrollRaf) return;
  _scrollRaf = true;
  requestAnimationFrame(() => {
    _scrollRaf = false;
    redraw(false);
  });
}, { passive: true });
$('stage').addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - $('stage').getBoundingClientRect().left);
}, { passive: false });
window.onresize = () => redraw(true);
