// studio-v2.js: automation↔slider sync, track-type picker, raw import, generators, FX presets,
// timecode/beats switch, properties toggle, continuous scroll, and full menu bar command wiring.

// ---- 1. Bidirectional Automation ↔ Sliders sync ----
function upsertAutoPoint(owner, key, value) {
  const list = owner?.auto?.[key];
  // Strictly do NOT create automation points on parameters without existing automation
  if (!Array.isArray(list) || !list.length) return false;
  const t = Math.max(0, head);
  const hit = list.find(p => Math.abs(p.t - t) < 0.05);
  if (hit) hit.v = value;
  else {
    list.push({ t, v: value });
    list.sort((a, b) => a.t - b.t);
  }
  document.querySelectorAll('#stage .autorow').forEach(el => {
    if (el._autoOwner === owner && el._autoKey === key) el._paint?.();
  });
  return true;
}

function syncTrackHeader(i) {
  const t = tracks[i];
  const rowEl = document.querySelectorAll('#stage .track')[i];
  if (!t || !rowEl) return;
  const vol = rowEl.querySelector('.head input.vol');
  if (vol && document.activeElement !== vol) {
    vol.value = t.volume;
    vol.title = 'Volume ' + (t.volume > 0.001 ? (20 * Math.log10(t.volume)).toFixed(1) : '-60.0') + ' dB';
  }
  const knob = rowEl.querySelector('.pan-knob');
  if (knob?._paint) knob._paint();
}

function syncBusRowSlider(i) {
  const b = master.buses?.[i];
  const rowEl = document.querySelectorAll('#buses .busrow')[i];
  if (!b || !rowEl) return;
  const input = rowEl.querySelector('input[type=range]');
  if (input && document.activeElement !== input) {
    input.value = b.volume;
    if (typeof syncSliderDb === 'function') syncSliderDb(input);
  }
}

function syncAutoSliders() {
  // Audio / MIDI tracks
  tracks.forEach((t, i) => {
    if (!t.auto) return;
    let headerDirty = false;
    if (t.auto.volume?.length) {
      const v = evalAuto(t.auto.volume, head, t.volume);
      if (Math.abs(v - t.volume) > 1e-4) { t.volume = v; headerDirty = true; }
      if (i === cur && busView < 0 && propsOpen) {
        const s = $('side').querySelector('[data-k="volume"]');
        if (s && document.activeElement !== s) { s.value = v; syncSliderDb?.(s); }
      }
    }
    if (t.auto.pan?.length) {
      const p = evalAuto(t.auto.pan, head, t.pan);
      if (Math.abs(p - t.pan) > 1e-4) { t.pan = p; headerDirty = true; }
      if (i === cur && busView < 0 && propsOpen) {
        const s = $('side').querySelector('[data-k="pan"]');
        if (s && document.activeElement !== s) s.value = p;
      }
    }
    for (const k of ['x', 'y', 'x2', 'y2']) {
      if (t.auto[k]?.length) {
        const v = evalAuto(t.auto[k], head, t[k] ?? 0);
        t[k] = v;
        if (i === cur && busView < 0 && propsOpen) {
          const s = $('side').querySelector(`[data-p="${k}"]`);
          if (s && document.activeElement !== s) s.value = v;
        }
      }
    }
    if (headerDirty) syncTrackHeader(i);
    if (i === cur && busView < 0 && propsOpen && (t.auto.x?.length || t.auto.y?.length || t.auto.x2?.length || t.auto.y2?.length)) {
      const svg = $('pad')?.querySelector('svg');
      if (svg) {
        const S = v => 120 + v * 92, Y = v => 120 - v * 92;
        const dots = t.dots === 2 ? [['x', 'y'], ['x2', 'y2']] : [['x', 'y']];
        dots.forEach(([x, y], d) => {
          svg.querySelector(`[data-d="${d}"]`)?.setAttribute('transform', `translate(${S(t[x] || 0)} ${Y(t[y] || 0)})`);
        });
      }
    }
  });

  // Effects tracks
  (master.buses || []).forEach((b, i) => {
    if (!b.auto?.volume?.length) return;
    const v = evalAuto(b.auto.volume, head, b.volume);
    if (Math.abs(v - b.volume) > 1e-4) {
      b.volume = v;
      syncBusRowSlider(i);
      if (busView === i && propsOpen) {
        const s = $('bvol');
        if (s && document.activeElement !== s) { s.value = v; syncSliderDb?.(s); }
      }
    }
  });

  // Master volume
  if (master.auto?.volume?.length) {
    const v = evalAuto(master.auto.volume, head, master.volume);
    const mv = $('mvol');
    if (mv && document.activeElement !== mv && Math.abs(Number(mv.value) - v) > 1e-4) {
      mv.value = v;
      syncSliderDb?.(mv);
    }
  }
}

// ---- 2. Settings helper + Timecode / Beats switch + Properties toggle ----
function updateSettings(patch) {
  const s = readSettings();
  Object.assign(s, patch);
  localStorage.setItem('settings', JSON.stringify(s));
  return s;
}

function syncClockModeButton() {
  const btn = $('clockmode');
  if (!btn) return;
  const isBeats = (prefs().clockMode || 'timecode') === 'beats';
  btn.innerHTML = isBeats
    ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 3v12.2a3.5 3.5 0 1 1-2-3.16V7l10-2v10.2a3.5 3.5 0 1 1-2-3.16V3z"/></svg>'
    : '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  btn.classList.toggle('beats', isBeats);
  btn.setAttribute('aria-label', isBeats ? 'Switch to Timecode' : 'Switch to Beats');
  btn.setAttribute('aria-pressed', String(isBeats));
  btn.title = isBeats ? 'Showing Beats (click for Timecode)' : 'Showing Timecode (click for Beats)';
}

function toggleClockMode() {
  const next = (prefs().clockMode || 'timecode') === 'beats' ? 'timecode' : 'beats';
  updateSettings({ clockMode: next });
  syncClockModeButton();
  clock();
  redraw();
}

if ($('clockmode')) {
  $('clockmode').onclick = toggleClockMode;
  syncClockModeButton();
}

// Properties panel toggle button on top bar (starts hidden to reduce lag)
if (!$('props')) {
  const propsBtn = document.createElement('button');
  propsBtn.id = 'props';
  propsBtn.textContent = 'Properties';
  propsBtn.title = 'Show / Hide right properties panel';
  propsBtn.innerHTML = icon('track') + '<span>Properties</span>';
  propsBtn.onclick = () => setPropsOpen(!propsOpen);
  $('export').parentElement.appendChild(propsBtn);
}
setPropsOpen(false);

ipcRenderer.on('settings-changed', () => {
  syncClockModeButton();
  clock();
  redraw(true);
});

// ---- 3. Separate Track Types (Mono, Stereo, Multichannel, MIDI) ----
function addTrackOfKind(kind) {
  stop();
  const t = newTrack(kind);
  const label = KIND_META[kind]?.label || 'Stereo';
  t.name = `${label} ${tracks.length + 1}`;
  cur = tracks.push(t) - 1;
  busView = -1; masterView = false; unselected = false;
  render();
  snack(`Added ${label} Track`);
}

function showAddTrackMenu(anchorEl) {
  const r = anchorEl?.getBoundingClientRect?.() || { left: 200, bottom: 48 };
  popMenu(r.left, r.bottom + 4, [
    ['Mono Track', () => addTrackOfKind('mono')],
    ['Stereo Track', () => addTrackOfKind('stereo')],
    ['Multichannel Track (7.1)', () => addTrackOfKind('multi')],
    ['MIDI Track', () => addTrackOfKind('midi')]
  ]);
}
$('add').onclick = e => { e.stopPropagation(); showAddTrackMenu($('add')); };

// ---- 4. Raw Audio Import ----
const RAW_FORMATS = [
  ['s16le', 'Signed 16-bit PCM (LE)'],
  ['s16be', 'Signed 16-bit PCM (BE)'],
  ['s24le', 'Signed 24-bit PCM (LE)'],
  ['s24be', 'Signed 24-bit PCM (BE)'],
  ['s32le', 'Signed 32-bit PCM (LE)'],
  ['s32be', 'Signed 32-bit PCM (BE)'],
  ['f32le', '32-bit Float (LE)'],
  ['f32be', '32-bit Float (BE)'],
  ['f64le', '64-bit Float (LE)'],
  ['f64be', '64-bit Float (BE)'],
  ['s8', 'Signed 8-bit PCM'],
  ['u8', 'Unsigned 8-bit PCM'],
  ['mulaw', 'μ-law (mu-law)'],
  ['alaw', 'A-law']
];

async function importRawAudio() {
  const r = await ipcRenderer.invoke('open', {
    properties: ['openFile'],
    filters: [
      { name: 'Raw audio', extensions: ['raw', 'pcm', 'bin', 'dat', 'ul', 'al'] },
      { name: 'All files', extensions: ['*'] }
    ]
  });
  if (r.canceled || !r.filePaths.length) return;
  const src = r.filePaths[0];
  const d = document.body.appendChild(document.createElement('dialog'));
  d.innerHTML = `<form method="dialog"><h4>Import Raw Audio</h4>
    <p style="font-size:11px;opacity:.75;word-break:break-all">${path.basename(src)}</p>
    <label>Encoding <select id="raw_fmt">${RAW_FORMATS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
    <label>Sample rate (Hz) <input type="number" id="raw_sr" min="1000" max="384000" value="48000"></label>
    <label>Channels <select id="raw_ch"><option value="1">1 (Mono)</option><option value="2" selected>2 (Stereo)</option><option value="4">4 (Quad)</option><option value="6">6 (5.1)</option><option value="8">8 (7.1)</option></select></label>
    <label>Start offset (bytes) <input type="number" id="raw_off" min="0" value="0"></label>
    <button value="ok">Import</button> <button value="">Cancel</button></form>`;
  d.showModal();
  const choice = await new Promise(done => d.onclose = () => {
    const out = d.returnValue === 'ok' ? {
      fmt: d.querySelector('#raw_fmt').value,
      sr: Math.max(1000, Math.min(384000, Number(d.querySelector('#raw_sr').value) || 48000)),
      ch: Number(d.querySelector('#raw_ch').value) || 2,
      off: Math.max(0, Math.floor(Number(d.querySelector('#raw_off').value) || 0))
    } : null;
    d.remove();
    done(out);
  });
  if (!choice) return;
  loadingOverlay(true, 'Importing raw audio…');
  let dir;
  try {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'raw-'));
    const rawIn = path.join(dir, 'in.raw');
    const wavOut = path.join(os.tmpdir(), `${path.basename(src, path.extname(src))}-raw-${Date.now()}.wav`);
    const bytes = await fs.promises.readFile(src);
    await fs.promises.writeFile(rawIn, bytes.subarray(Math.min(choice.off, bytes.length)));
    await new Promise((ok, no) => execFile(
      ffmpeg,
      ['-y', '-f', choice.fmt, '-ar', String(choice.sr), '-ac', String(choice.ch), '-i', rawIn, '-c:a', 'pcm_f32le', wavOut],
      (err, _so, se) => err ? no(new Error(se?.trim().split('\n').pop() || err.message)) : ok()
    ));
    // If current track is MIDI, create a matching audio track
    if (!tracks[cur] || trackKind(tracks[cur]) === 'midi') {
      const k = choice.ch === 1 ? 'mono' : choice.ch <= 2 ? 'stereo' : 'multi';
      cur = tracks.push(newTrack(k)) - 1;
    }
    await addFiles([wavOut]);
    snack(`Imported raw audio (${choice.ch} ch, ${choice.sr} Hz)`);
  } finally {
    loadingOverlay(false);
    if (dir) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---- 5. Additional Audio Generators ----
function writeFloatWav(channels, sr, filePath) {
  const nCh = channels.length, nSamples = channels[0].length;
  const dataSize = nSamples * nCh * 4;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20); header.writeUInt16LE(nCh, 22);
  header.writeUInt32LE(sr, 24); header.writeUInt32LE(sr * nCh * 4, 28);
  header.writeUInt16LE(nCh * 4, 32); header.writeUInt16LE(32, 34);
  header.write('data', 36); header.writeUInt32LE(dataSize, 40);
  const interleaved = new Float32Array(nSamples * nCh);
  for (let i = 0; i < nSamples; i++) {
    for (let c = 0; c < nCh; c++) interleaved[i * nCh + c] = channels[c][i];
  }
  return fs.promises.writeFile(filePath, Buffer.concat([header, Buffer.from(interleaved.buffer)]));
}

async function generateChirp() {
  const r = await form('Generate Chirp / Sweep', [
    ['f0', 'Start frequency (Hz)', 'number', 100],
    ['f1', 'End frequency (Hz)', 'number', 4000],
    ['len', 'Length (s)', 'number', 5],
    ['db', 'Level (dB)', 'number', -12],
    ['log', 'Logarithmic (1=yes, 0=linear)', 'number', 1]
  ]);
  if (!r) return;
  const sr = ctx.sampleRate, len = Math.max(0.1, Math.min(600, Number(r.len) || 5));
  const f0 = Math.max(20, Number(r.f0) || 100), f1 = Math.max(20, Number(r.f1) || 4000);
  const amp = 10 ** (Math.min(0, Number(r.db) || -12) / 20), isLog = Number(r.log) !== 0;
  const n = Math.round(len * sr), data = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const f = isLog ? f0 * (f1 / f0) ** u : f0 + (f1 - f0) * u;
    phase += 2 * Math.PI * f / sr;
    data[i] = Math.sin(phase) * amp;
  }
  const file = path.join(os.tmpdir(), `chirp-${Date.now()}.wav`);
  await writeFloatWav([data], sr, file);
  await addFiles([file]);
}

async function generateSilence() {
  const r = await form('Generate Silence', [['len', 'Length (s)', 'number', 5]]);
  if (!r) return;
  const sr = ctx.sampleRate, len = Math.max(0.1, Math.min(600, Number(r.len) || 5));
  const data = new Float32Array(Math.round(len * sr));
  const file = path.join(os.tmpdir(), `silence-${Date.now()}.wav`);
  await writeFloatWav([data], sr, file);
  await addFiles([file]);
}

async function generateVinyl() {
  const r = await form('Generate Vinyl Noise', [['len', 'Length (s)', 'number', 30], ['crackle', 'Crackle (0 to 100)', 'number', 50], ['hiss', 'Hiss and rumble (0 to 100)', 'number', 40]]);
  if (!r) return;
  const sr = ctx.sampleRate, n = Math.round(Math.max(0.1, Math.min(600, Number(r.len) || 30)) * sr);
  const amount = v => Math.max(0, Math.min(100, Number(v) || 0)) / 100;
  const crackle = amount(r.crackle), hiss = amount(r.hiss);
  const channels = [0, 1].map(() => {
    const d = new Float32Array(n);
    let rumble = 0, click = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      rumble = (rumble + 0.004 * w) / 1.004;
      if (Math.random() < (crackle * 18) / sr) click = (Math.random() < 0.08 ? 0.6 : 0.18) * (Math.random() < 0.5 ? -1 : 1);
      click *= 0.93;
      d[i] = Math.max(-1, Math.min(1, click * crackle + (w * 0.006 + rumble * 0.6) * hiss));
    }
    return d;
  });
  const file = path.join(os.tmpdir(), `vinyl-${Date.now()}.wav`);
  await writeFloatWav(channels, sr, file);
  await addFiles([file]);
}

const DTMF = {
  '1': [697, 1209], '2': [697, 1336], '3': [697, 1477], 'A': [697, 1633],
  '4': [770, 1209], '5': [770, 1336], '6': [770, 1477], 'B': [770, 1633],
  '7': [852, 1209], '8': [852, 1336], '9': [852, 1477], 'C': [852, 1633],
  '*': [941, 1209], '0': [941, 1336], '#': [941, 1477], 'D': [941, 1633]
};
async function generateDtmf() {
  const r = await form('Generate DTMF Tone', [
    ['seq', 'Digits (0-9 * # A-D)', 'text', '1234567890'],
    ['tone', 'Tone duration (ms)', 'number', 150],
    ['gap', 'Pause duration (ms)', 'number', 80],
    ['db', 'Level (dB)', 'number', -12]
  ]);
  if (!r) return;
  const sr = ctx.sampleRate, chars = String(r.seq || '').toUpperCase().split('').filter(c => DTMF[c]);
  if (!chars.length) return snack('Enter at least one valid DTMF digit (0-9 * # A-D)');
  const toneN = Math.round(sr * Math.max(20, Number(r.tone) || 150) / 1000);
  const gapN = Math.round(sr * Math.max(0, Number(r.gap) || 80) / 1000);
  const amp = 10 ** (Math.min(0, Number(r.db) || -12) / 20) * 0.5;
  const data = new Float32Array(chars.length * (toneN + gapN));
  let p = 0;
  for (const ch of chars) {
    const [f1, f2] = DTMF[ch];
    for (let i = 0; i < toneN; i++) {
      const env = Math.min(1, i / 64, (toneN - 1 - i) / 64);
      data[p++] = (Math.sin(2 * Math.PI * f1 * i / sr) + Math.sin(2 * Math.PI * f2 * i / sr)) * amp * env;
    }
    p += gapN;
  }
  const file = path.join(os.tmpdir(), `dtmf-${Date.now()}.wav`);
  await writeFloatWav([data], sr, file);
  await addFiles([file]);
}

async function generateTest71() {
  const r = await form('Generate 7.1 Channel Test', [
    ['step', 'Seconds per channel', 'number', 1],
    ['db', 'Level (dB)', 'number', -12]
  ]);
  if (!r) return;
  const sr = ctx.sampleRate, stepS = Math.max(0.25, Math.min(10, Number(r.step) || 1));
  const stepN = Math.round(sr * stepS), totalN = stepN * 8;
  const amp = 10 ** (Math.min(0, Number(r.db) || -12) / 20);
  const freqs = [440, 554.37, 659.25, 80, 329.63, 392, 493.88, 587.33];
  const channels = Array.from({ length: 8 }, () => new Float32Array(totalN));
  for (let c = 0; c < 8; c++) {
    const start = c * stepN;
    for (let i = 0; i < stepN; i++) {
      const env = Math.min(1, i / 400, (stepN - 1 - i) / 400);
      channels[c][start + i] = Math.sin(2 * Math.PI * freqs[c] * i / sr) * amp * env;
    }
  }
  const file = path.join(os.tmpdir(), `test71-${Date.now()}.wav`);
  await writeFloatWav(channels, sr, file);
  cur = tracks.push(newTrack('multi')) - 1;
  tracks[cur].name = '7.1 Channel Test';
  tracks[cur].mode = 'original';
  await addFiles([file]);
}

// ---- 6. Effect Presets (.truesrsfx) ----
const currentFxTarget = () => busView >= 0 ? master.buses[busView] : masterView ? master : tracks[cur];

async function saveFxPreset(target = currentFxTarget()) {
  if (!target?.fx?.length) return snack('No effects to save on this target');
  const r = await ipcRenderer.invoke('save', {
    defaultPath: 'preset.truesrsfx',
    filters: [{ name: 'TrueSurround Effects Preset', extensions: ['truesrsfx'] }]
  });
  if (r.canceled) return;
  const payload = { format: 'truesrsfx', version: 1, fx: target.fx };
  await fs.promises.writeFile(r.filePath, JSON.stringify(payload, null, 2), 'utf8');
  snack('Effects preset saved');
}

async function applyFxPresetData(parsed, target = currentFxTarget()) {
  const list = Array.isArray(parsed) ? parsed : parsed?.fx;
  if (!Array.isArray(list)) throw new Error('Invalid .truesrsfx preset file');
  const valid = list.filter(item => item && FX[item.type]).map(item => ({ type: item.type, values: { ...(item.values || {}) } }));
  if (!valid.length) throw new Error('Preset contains no supported effects');
  const mode = target.fx?.length ? await ask('Replace current effects or append preset?', ['Replace', 'Append', 'Cancel']) : 'Replace';
  if (mode === 'Cancel') return;
  target.fx = mode === 'Append' ? [...(target.fx || []), ...valid] : valid;
  const was = !!playing; stop(); rack(); if (was) run(play)();
  snack(`Loaded ${valid.length} effect(s)`);
}

async function loadFxPresetFile(file, target = currentFxTarget()) {
  const text = await fs.promises.readFile(file, 'utf8');
  await applyFxPresetData(JSON.parse(text), target);
}

async function loadFxPreset(target = currentFxTarget()) {
  const r = await pick('TrueSurround Effects Preset', ['truesrsfx']);
  if (r.canceled || !r.filePaths.length) return;
  await loadFxPresetFile(r.filePaths[0], target);
}

function decorateRackPresets(t, box) {
  const selFx = box.querySelector('#addfx');
  if (!selFx || box.querySelector('.preset-bar')) return;
  const bar = document.createElement('div');
  bar.className = 'preset-bar';
  const loadBtn = make('button', ''); loadBtn.textContent = 'Load preset…'; loadBtn.title = 'Load .truesrsfx effect preset';
  const saveBtn = make('button', ''); saveBtn.textContent = 'Save preset…'; saveBtn.title = 'Save .truesrsfx effect preset';
  loadBtn.onclick = run(() => loadFxPreset(t));
  saveBtn.onclick = run(() => saveFxPreset(t));
  bar.append(loadBtn, saveBtn);
  selFx.after(bar);
}

// ---- 7. Apply Row Size preset from menu ----
function setAllRowSizes(size) {
  updateSettings({ trackSize: size });
  const th = rowPresetHeight('track'), fh = rowPresetHeight('fx'), mh = rowPresetHeight('master');
  tracks.forEach(t => t.height = th);
  (master.buses || []).forEach(b => b.height = fh);
  master.height = mh;
  render();
  snack(`Row size: ${size[0].toUpperCase() + size.slice(1)}`);
}

// ---- 8. Register all full menu bar commands ----
Object.assign(extraCommands, {
  'add-mono': () => addTrackOfKind('mono'),
  'add-stereo': () => addTrackOfKind('stereo'),
  'add-multi': () => addTrackOfKind('multi'),
  'add-midi-track': () => addTrackOfKind('midi'),
  'add-fx-bus': () => $('addbus')?.click(),
  'del-track': () => { if (!tracks[cur]?.clips.length || confirm('Delete this track and its clips?')) removeTrack(cur); },
  'import-raw': importRawAudio,
  'gen-chirp': generateChirp,
  'gen-silence': generateSilence,
  'gen-vinyl': generateVinyl,
  'gen-dtmf': generateDtmf,
  'gen-test71': generateTest71,
  'fx-load-preset': () => loadFxPreset(),
  'fx-save-preset': () => saveFxPreset(),
  'fx-master': () => { masterView = true; busView = -1; document.querySelector('.tabs [data-tab=effects]')?.click(); rack(); },
  'fx-clear': () => {
    const t = currentFxTarget();
    if (!t?.fx?.length) return;
    if (confirm('Clear all effects on the current target?')) {
      const was = !!playing; stop(); t.fx = []; rack(); if (was) run(play)();
    }
  },
  'loop': () => $('loop')?.click(),
  'metro': () => $('metro')?.click(),
  'prev': () => $('prev')?.click(),
  'next': () => $('next')?.click(),
  'clockmode': toggleClockMode,
  'toggle-cscroll': () => {
    const on = !prefs().continuousScroll;
    updateSettings({ continuousScroll: on });
    snack(`Continuous scroll ${on ? 'on' : 'off'}`);
  },
  'toggle-props': () => setPropsOpen(!propsOpen),
  'size-small': () => setAllRowSizes('small'),
  'size-default': () => setAllRowSizes('default'),
  'size-big': () => setAllRowSizes('big')
});

// Ensure rack shows preset buttons immediately on startup
rack();
