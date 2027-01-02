// SoundFont instruments from ./soundfonts (real-time WorkletSynthesizer for live playback & piano roll,
// offline synth-render.mjs only for export), a 3 layer oscillator, and the CC event editor
const SF_DIR = require('path').join(__dirname, 'soundfonts'), rendered = new Map();
const soundfonts = () => { try { return fs.readdirSync(SF_DIR).filter(f => /\.sf[23]$/i.test(f)); } catch { return []; } };
const instrumentOf = t => {
  if (t.instrument === 'osc') return 'osc';
  const list = soundfonts();
  return list.includes(t.instrument) ? t.instrument : list.find(f => f === JSON.parse(localStorage.getItem('settings') || '{}').soundfont) || list.find(f => /musescore/i.test(f)) || list[0] || 'osc';
};
const layersOf = t => t.osc ||= [{ on: true, wave: t.wave || 'triangle', detune: 0, level: 1 }, { on: false, wave: 'sawtooth', detune: 7, level: 0.5 }, { on: false, wave: 'square', detune: -1200, level: 0.4 }];
const midiKey = (t, c) => JSON.stringify([instrumentOf(t), t.program ?? -1, !!t.drums, c.notes, c.cc || []]);

// ---- Real-time SoundFont engine (single shared WorkletSynthesizer instance) ----
const _sfBytesCache = new Map(); // sfName -> Uint8Array
let _sharedSynth = null; // single instance reused across all tracks & piano roll
let _spessaModulePromise = null;
let _spessaLib = null;

async function ensureSpessaProcessor() {
  if (!_spessaLib) _spessaLib = require('spessasynth_lib');
  if (!_spessaModulePromise) {
    const procPath = require('path').join(__dirname, 'node_modules', 'spessasynth_lib', 'dist', 'spessasynth_processor.min.js');
    const code = await fs.promises.readFile(procPath, 'utf8');
    const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const addFn = window._addModuleRaw || ctx.audioWorklet.addModule.bind(ctx.audioWorklet);
    _spessaModulePromise = addFn.call(ctx.audioWorklet, blobUrl).finally(() => {
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    });
  }
  return _spessaModulePromise;
}

async function getSoundFontBytes(sf) {
  if (!_sfBytesCache.has(sf)) {
    const buf = await fs.promises.readFile(require('path').join(SF_DIR, sf));
    _sfBytesCache.set(sf, new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice());
  }
  return _sfBytesCache.get(sf);
}

async function createSynth() {
  if (ctx.state === 'suspended') { try { await ctx.resume(); } catch {} }
  const synth = new _spessaLib.WorkletSynthesizer(ctx);
  await synth.isReady;
  return { synth, sf: '', connectedTo: null, queue: Promise.resolve() };
}

// Single shared WorkletSynthesizer instance for all live MIDI playback and Piano Roll preview
function getLiveSynth(t) {
  const sf = instrumentOf(t);
  if (sf === 'osc') return Promise.resolve(null);
  _sharedSynth ||= { ready: ensureSpessaProcessor().then(createSynth) };
  return _sharedSynth.ready.then(entry => {
    const job = entry.queue.then(async () => {
      if (entry.sf === sf) return entry;
      status(`Loading SoundFont ${sf}…`);
      const bytes = await getSoundFontBytes(sf);
      if (entry.sf) { try { await entry.synth.soundBankManager.deleteSoundBank('main'); } catch {} }
      await entry.synth.soundBankManager.addSoundBank(bytes.buffer.slice(0), 'main');
      entry.sf = sf;
      status();
      return entry;
    });
    entry.queue = job.catch(() => {});
    return job;
  });
}

function disposeSynths() {
  if (!_sharedSynth) return;
  const old = _sharedSynth;
  _sharedSynth = null;
  old.ready.then(entry => {
    detachLiveSynth(entry);
    try { entry.synth.destroy(); } catch {}
  }).catch(() => {});
}

function attachLiveSynth(entry, target) {
  if (entry.connectedTo && entry.connectedTo !== target) {
    try { entry.synth.disconnect(entry.connectedTo); } catch {}
    entry.connectedTo = null;
  }
  if (entry.connectedTo !== target) {
    entry.synth.connect(target);
    entry.connectedTo = target;
  }
}

function detachLiveSynth(entry) {
  try { entry.synth.stopAll(true); } catch {}
  if (entry.connectedTo) {
    try { entry.synth.disconnect(entry.connectedTo); } catch {}
    entry.connectedTo = null;
  }
}

// Schedules all SoundFont MIDI clips on a track in real time using a tight lookahead timer
function startLiveMidiTrack(entry, t, from, startWhen) {
  const synth = entry.synth;
  const pitchShift = Math.round(t.pitch || 0);
  const events = [];
  const initProgram = new Map();
  const initCC = new Map();
  const activeAtStart = [];
  const channels = new Set();

  for (const c of t.clips) {
    if (!c.notes?.length) continue;
    // Once rendered audio exists in cache, skip live playback for this clip
    if (rendered.has(midiKey(t, c))) continue;
    const clipEnd = c.start + c.dur;
    if (clipEnd <= from) continue;
    const lo = c.offset;
    const hi = c.offset + c.dur;
    const toProj = noteT => c.start + (noteT - c.offset);
    const drumSet = new Set(Array.isArray(c.drumChannels) ? c.drumChannels : []);
    if (t.drums) drumSet.add(9);

    for (const e of c.cc || []) {
      const ch = drumSet.has(e.ch ?? 0) ? 9 : (e.ch ?? 0);
      channels.add(ch);
      const pt = toProj(e.t);
      if (e.type === 'program') {
        if (pt <= from) initProgram.set(ch, e.v);
        else if (e.t <= hi) events.push({ t: pt, pri: 0.4, fn: at => synth.programChange(ch, e.v, at) });
      } else if (e.type === 'pitch') {
        if (pt <= from) initCC.set(`${ch}:pitch`, [ch, 'pitch', e.v]);
        else if (e.t <= hi) events.push({ t: pt, pri: 0.5, fn: at => synth.pitchWheel(ch, e.v, at) });
      } else {
        if (pt <= from) initCC.set(`${ch}:${e.c}`, [ch, e.c, e.v]);
        else if (e.t <= hi) events.push({ t: pt, pri: 0.5, fn: at => synth.controllerChange(ch, e.c, e.v, at) });
      }
    }

    for (const n of c.notes) {
      if (n.t + n.d <= lo || n.t >= hi) continue;
      const rawCh = n.ch ?? 0;
      const ch = (t.drums || drumSet.has(rawCh)) ? 9 : rawCh;
      const prog = (t.program ?? -1) >= 0 ? t.program : (n.p ?? 0);
      const note = Math.max(0, Math.min(127, n.n + pitchShift));
      const vel = Math.max(1, Math.min(127, Math.round((n.v ?? 0.8) * 127)));
      channels.add(ch);
      if (!initProgram.has(ch)) initProgram.set(ch, prog);

      const tOn = toProj(Math.max(n.t, lo));
      const tOff = toProj(Math.min(n.t + n.d, hi));
      if (tOff <= from) continue;

      if (tOn < from && tOff > from) {
        activeAtStart.push([ch, note, vel, prog]);
      } else {
        events.push({ t: tOn, pri: 1, fn: (at, queued) => { synth.programChange(ch, prog, at); synth.noteOn(ch, note, vel, at); queued.set(`${ch}:${note}`, at.time); } });
      }
      events.push({ t: tOff, pri: 0, fn: (at, queued) => { synth.noteOff(ch, note, at); if (queued.get(`${ch}:${note}`) <= at.time) queued.delete(`${ch}:${note}`); } });
    }
  }

  if (!events.length && !activeAtStart.length) return () => {};

  events.sort((a, b) => a.t - b.t || a.pri - b.pri);

  try { synth.stopAll(true); } catch {}
  for (const ch of channels) {
    if (initProgram.has(ch)) synth.programChange(ch, initProgram.get(ch));
  }
  for (const [ch, cc, val] of initCC.values()) {
    if (cc === 'pitch') synth.pitchWheel(ch, val);
    else synth.controllerChange(ch, cc, val);
  }
  for (const [ch, note, vel, prog] of activeAtStart) {
    synth.programChange(ch, prog);
    synth.noteOn(ch, note, vel);
  }

  // Events are sent early with an exact time, so a busy UI thread cannot make notes late
  let idx = 0;
  const LOOKAHEAD = 0.25, queued = new Map(); // note -> the time its noteOn will sound
  const pump = () => {
    const horizon = from + (ctx.currentTime - startWhen) + LOOKAHEAD;
    while (idx < events.length && events[idx].t <= horizon) {
      const e = events[idx++];
      const time = Math.max(ctx.currentTime, startWhen + e.t - from);
      try { e.fn({ time }, queued); } catch {}
    }
    if (idx >= events.length) clearInterval(timer);
  };
  const timer = setInterval(pump, 25);
  pump();

  return () => {
    clearInterval(timer);
    // cancel notes already sent ahead: release each right after it would start
    for (const [key, time] of queued) {
      const [ch, note] = key.split(':').map(Number);
      try { synth.noteOff(ch, note, { time: Math.max(ctx.currentTime, time) + 0.005 }); } catch {}
    }
    detachLiveSynth(entry);
  };
}

// Renders a single MIDI clip to a WAV file (stored on c.file so .truesrs saves it automatically!)
async function renderMidiClip(t, c) {
  const sf = instrumentOf(t);
  if (sf === 'osc' || !c.notes?.length) return null;
  status(`Rendering ${c.name || 'MIDI'} with ${sf}…`);
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'synth-'));
  const job = path.join(dir, 'job.json'), out = path.join(dir, 'out.raw');
  const seconds = Math.max(0.5, c.notes.reduce((m, n) => Math.max(m, n.t + n.d), 0) + 2);
  try {
    await fs.promises.writeFile(job, JSON.stringify({
      soundfont: path.join(SF_DIR, sf),
      sampleRate: ctx.sampleRate,
      notes: c.notes,
      cc: c.cc || [],
      drumChannels: Array.isArray(c.drumChannels) ? c.drumChannels : [],
      program: t.program ?? -1,
      drums: !!t.drums,
      seconds
    }));
    await new Promise((ok, no) => execFile(process.execPath, [path.join(__dirname, 'synth-render.mjs'), job, out],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, (err, _o, e) => err ? no(new Error(e || err.message)) : ok()));
    const raw = await fs.promises.readFile(out);
    const data = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    const nSamples = Math.floor(data.length / 2);
    const buf = ctx.createBuffer(2, nSamples, ctx.sampleRate);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    for (let i = 0; i < nSamples; i++) { L[i] = data[i * 2]; R[i] = data[i * 2 + 1]; }
    // Write WAV so c.file is a real audio file that project.js bundles into .truesrs
    const wavFile = path.join(os.tmpdir(), `midi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.wav`);
    const wavBuf = toWav(buf);
    await fs.promises.writeFile(wavFile, wavBuf);
    c.file = wavFile;
    c.renderedKey = midiKey(t, c);
    cache.set(wavFile, buf);
    rendered.set(c.renderedKey, buf);
    status();
    return buf;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

async function renderMidiTrack(t) {
  const clips = (t?.clips || []).filter(c => c.notes?.length);
  if (!clips.length) return snack('No MIDI clips on this track');
  if (instrumentOf(t) === 'osc') return snack('Oscillator tracks do not need rendering');
  $('busy').hidden = false;
  try {
    for (const c of clips) await renderMidiClip(t, c);
    snack(`Rendered ${clips.length} MIDI clip(s) to audio`);
    render();
    refresh();
  } finally {
    $('busy').hidden = true;
    status();
  }
}

// Offline SoundFont rendering (used when exporting)
async function prepareMidi(skipFailed = false) {
  for (const t of tracks) for (const c of t.clips.filter(c => c.notes)) {
    const sf = instrumentOf(t), key = midiKey(t, c);
    if (sf === 'osc') continue;
    if (c.file && cache.has(c.file) && c.renderedKey === key) {
      rendered.set(key, cache.get(c.file));
      continue;
    }
    if (rendered.has(key)) continue;
    try { await renderMidiClip(t, c); }
    catch (e) {
      if (!skipFailed) throw e;
      status(`Error: could not render ${c.name || 'MIDI clip'}: ${e.message}`);
    }
  }
}

function instrumentPanel(t) {
  if (typeof trackKind === 'function' && trackKind(t) !== 'midi' && !t.clips?.some(c => c.notes)) return;
  const old = $('side').querySelector('[data-k=wave]')?.closest('details');
  if (!old) return;
  const sfList = soundfonts();
  const isCustom = !!t.instrument && (t.instrument === 'osc' || sfList.includes(t.instrument));
  const selectedVal = isCustom ? t.instrument : '';
  const resolved = instrumentOf(t);
  old.innerHTML = summary('instrument', 'Instrument (MIDI)') +
    `<label>Sound <select id="inst"><option value="">By settings (${resolved})</option>${sfList.map(f => `<option value="${f}">${f}</option>`).join('')}<option value="osc">Oscillator</option></select></label><div id="instbody"></div>`;
  const body = old.querySelector('#instbody'), inst = old.querySelector('#inst');
  inst.value = selectedVal;
  inst.onchange = () => {
    if (inst.value === '') delete t.instrument;
    else t.instrument = inst.value;
    panel(); refresh();
  };
  if (resolved === 'osc') {
    body.innerHTML = layersOf(t).map((l, i) => `<div class="field"><input type="checkbox" class="switch" data-i="${i}" data-o="on" ${l.on ? 'checked' : ''}>
      <select data-i="${i}" data-o="wave">${['sine', 'square', 'sawtooth', 'triangle'].map(w => `<option ${w === l.wave ? 'selected' : ''}>${w}</option>`).join('')}</select></div>
      <label>Detune (cents)<input type="range" data-i="${i}" data-o="detune" min="-1200" max="1200" step="1" value="${l.detune}"></label>
      <label>Level<input type="range" data-i="${i}" data-o="level" min="0" max="1" step="0.01" value="${l.level}"></label>`).join('');
  } else {
    body.innerHTML = `<button id="rerender_midi" style="width:100%;margin-top:6px">Re-render MIDI to audio</button>`;
    body.querySelector('#rerender_midi').onclick = run(() => renderMidiTrack(t));
  }
  body.querySelectorAll('[data-o]').forEach(el => el.onchange = () => {
    layersOf(t)[el.dataset.i][el.dataset.o] = el.type === 'checkbox' ? el.checked : el.dataset.o === 'wave' ? el.value : Number(el.value);
    refresh();
  });

}

function eventEditor(t) {
  const clip = t.clips.find(c => c.notes && picked.has(c)) || t.clips.find(c => c.notes);
  if (!clip) return snack('This track has no MIDI clip');
  if (instrumentOf(t) === 'osc') snack('CC events apply to SoundFont instruments only');
  const d = document.body.appendChild(document.createElement('dialog'));
  d.innerHTML = `<h4>CC events</h4><table><thead><tr><th>Time (s)</th><th>CC</th><th>Value</th><th></th></tr></thead><tbody></tbody></table><button id="ccadd">Add event</button> <button id="ccok">Apply</button> <button id="ccno">Cancel</button>`;
  const row = (e = { t: 0, c: 11, v: 127 }) => {
    const tr = d.querySelector('tbody').appendChild(document.createElement('tr'));
    tr.innerHTML = [['t', 0, 36000, 0.01], ['c', 0, 119, 1], ['v', 0, 127, 1]].map(([k, min, max, step]) => `<td><input type="number" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${e[k]}"></td>`).join('') + '<td><button>×</button></td>';
    tr.querySelector('button').onclick = () => tr.remove();
  };
  (clip.cc || []).forEach(row);
  d.querySelector('#ccadd').onclick = () => row();
  d.querySelector('#ccno').onclick = () => d.close();
  d.querySelector('#ccok').onclick = () => {
    clip.cc = [...d.querySelectorAll('tbody tr')].map(tr => Object.fromEntries([...tr.querySelectorAll('input')].map(i => [i.dataset.k, Math.max(+i.min, Math.min(+i.max, +i.value || 0))])));
    d.close(); refresh();
  };
  d.onclose = () => d.remove();
  d.showModal();
}
