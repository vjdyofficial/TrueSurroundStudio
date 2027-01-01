// pitch, tuning and clip speed are rendered ahead with FFmpeg, so nothing adds latency
const variants = new Map(), working = new Map();
const ratioOf = t => 2 ** ((t.pitch || 0) / 12) * (t.tune || 440) / 440;
const speedPitchRatio = c => c.preservePitch === false ? c.speed || 1 : 1;
function tempoFilter(x) {
  const steps = [];
  while (x < 0.5) { steps.push(0.5); x /= 0.5; }
  while (x > 2) { steps.push(2); x /= 2; }
  return [...steps, x].map(v => 'atempo=' + v.toFixed(6));
}
const shiftFilter = (sr, speed, ratio) => [`asetrate=${Math.round(sr * ratio)}`, `aresample=${sr}`, ...tempoFilter(speed / ratio)].join(',');
const idOf = new WeakMap(); let ids = 0;
const shiftKey = (buf, speed, ratio) => { if (!idOf.has(buf)) idOf.set(buf, ++ids); return `${idOf.get(buf)}|${speed}|${ratio}`; };
const shifted = (buf, speed, ratio) => speed === 1 && ratio === 1 ? buf : variants.get(shiftKey(buf, speed, ratio));

function prepareShift(buf, speed, ratio) {
  if (shifted(buf, speed, ratio)) return Promise.resolve();
  const key = shiftKey(buf, speed, ratio);
  if (!working.has(key)) working.set(key, (async () => {
    const n = buf.numberOfChannels, sr = buf.sampleRate, raw = new Float32Array(buf.length * n);
    for (let c = 0; c < n; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) raw[i * n + c] = d[i]; }
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'shift-')), a = path.join(dir, 'in'), b = path.join(dir, 'out');
    try {
      await fs.promises.writeFile(a, Buffer.from(raw.buffer));
      const fmt = ['-f', 'f32le', '-ar', String(sr), '-ac', String(n)];
      await new Promise((ok, no) => execFile(ffmpeg, ['-y', ...fmt, '-i', a, '-af', shiftFilter(sr, speed, ratio), ...fmt, b], (err, so, se) => err ? no(new Error(se || err.message)) : ok()));
      const bytes = await fs.promises.readFile(b);
      const out = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
      const length = Math.round(buf.length / speed), res = ctx.createBuffer(n, length, sr);
      for (let c = 0; c < n; c++) { const d = res.getChannelData(c); for (let i = 0; i < length && i * n + c < out.length; i++) d[i] = out[i * n + c]; }
      variants.set(key, res);
    } finally { working.delete(key); await fs.promises.rm(dir, { recursive: true, force: true }); }
  })());
  return working.get(key);
}
const sourceOf = c => { if (!c.reverse) return cache.get(c.file); makeReversed(c.file); return cache.get(reversedName(c.file)); };
async function prepareShifts() {
  for (const t of tracks) for (const c of t.clips) {
    const buf = c.notes ? rendered.get(midiKey(t, c)) : sourceOf(c);
    if (!buf) continue; // oscillator instrument
    status('Preparing audio…');
    if (!c.notes) await prepareShift(buf, c.speed || 1, 1);
    await prepareShift(buf, c.notes ? 1 : c.speed || 1, ratioOf(t) * (c.notes ? 1 : speedPitchRatio(c)));
  }
}

// offsets and lengths are in timeline seconds, so they scale with the speed
async function setSpeed() {
  const list = chosen().filter(c => c.file);
  if (!list.length) return snack('Speed applies to audio clips');
  const r = await form('Clip speed', [
    ['v', 'Speed (0.25 to 4)', 'number', list[0].speed || 1],
    ['preservePitch', 'Preserve original pitch', 'checkbox', list[0].preservePitch !== false]
  ]);
  if (!r) return;
  const speed = Math.max(0.25, Math.min(4, Number(r.v) || 1));
  for (const c of list) {
    c.preservePitch = r.preservePitch;
    const track = tracks.find(t => t.clips.includes(c)) || {};
    await prepareShift(sourceOf(c), speed, ratioOf(track) * (c.preservePitch ? 1 : speed));
    const k = (c.speed || 1) / speed;
    c.offset *= k; c.dur *= k; c.speed = speed;
  }
  render(); refresh();
}

// surround: distance makes it quieter, spread widens it across more speakers
gains = t => {
  if (t.mode === 'specific') return CH.map((n, i) => +(i === t.out));
  const spread = t.spread || 0, near = 1 - 0.8 * (t.far || 0);
  const w = POS.map(p => p ? 1 / ((p[0] - t.x) ** 2 + (p[1] - t.y) ** 2 + 0.05 + 4 * spread * spread) : 0);
  const size = Math.hypot(...w);
  return w.map((v, i) => i === 3 ? t.lfe : v / size * near);
};
const dB = g => g < 0.001 ? '-∞' : (20 * Math.log10(g)).toFixed(1);
function surroundPanel(t) {
  const pad = $('pad');
  if (!pad) return;
  const box = document.createElement('div');
  box.innerHTML = [['far', 'Near → Far'], ['spread', 'Spread']].map(([k, label]) => `<label>${label}<input type="range" data-s="${k}" min="0" max="1" step="0.01" value="${t[k] || 0}"></label>`).join('') + '<div id="hear"></div>';
  pad.after(box);
  const show = () => box.querySelector('#hear').innerHTML = gains(t).map((g, i) => `<span style="opacity:${0.3 + 0.7 * Math.min(1, g * 1.5)}">${CH[i]} ${dB(g)}</span>`).join('');
  box.querySelectorAll('[data-s]').forEach(el => el.oninput = () => { t[el.dataset.s] = Number(el.value); show(); remix(); });
  pad.addEventListener('pointermove', show); pad.addEventListener('pointerdown', show);
  show();
}
