// SoundFont instruments from ./soundfonts, a 3 layer oscillator, and the CC event editor
const SF_DIR = require('path').join(__dirname, 'soundfonts'), rendered = new Map();
const soundfonts = () => { try { return fs.readdirSync(SF_DIR).filter(f => /\.sf[23]$/i.test(f)); } catch { return []; } };
const instrumentOf = t => {
  if (t.instrument === 'osc') return 'osc';
  const list = soundfonts();
  return list.includes(t.instrument) ? t.instrument : list.find(f => f === JSON.parse(localStorage.getItem('settings') || '{}').soundfont) || list.find(f => /musescore/i.test(f)) || list[0] || 'osc';
};
const layersOf = t => t.osc ||= [{ on: true, wave: t.wave || 'triangle', detune: 0, level: 1 }, { on: false, wave: 'sawtooth', detune: 7, level: 0.5 }, { on: false, wave: 'square', detune: -1200, level: 0.4 }];
const midiKey = (t, c) => JSON.stringify([instrumentOf(t), t.program ?? -1, !!t.drums, c.notes, c.cc || []]);

async function prepareMidi() {
  for (const t of tracks) for (const c of t.clips.filter(c => c.notes)) {
    const sf = instrumentOf(t), key = midiKey(t, c);
    if (sf === 'osc' || rendered.has(key)) continue;
    status(`Rendering ${c.name} with ${sf}…`);
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'synth-'));
    const job = path.join(dir, 'job.json'), out = path.join(dir, 'out.raw');
    const seconds = c.notes.reduce((m, n) => Math.max(m, n.t + n.d), 0) + 2;
    try {
      await fs.promises.writeFile(job, JSON.stringify({ soundfont: path.join(SF_DIR, sf), sampleRate: ctx.sampleRate, notes: c.notes, cc: c.cc || [], program: t.program ?? -1, drums: !!t.drums, seconds }));
      await new Promise((ok, no) => execFile(process.execPath, [path.join(__dirname, 'synth-render.mjs'), job, out],
        { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, (err, o, e) => err ? no(new Error(e || err.message)) : ok()));
      const raw = await fs.promises.readFile(out);
      const data = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
      const buf = ctx.createBuffer(2, data.length / 2, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = data[i * 2 + ch]; }
      rendered.set(key, buf);
    } finally { await fs.promises.rm(dir, { recursive: true, force: true }); }
  }
}

function instrumentPanel(t) {
  const old = $('side').querySelector('[data-k=wave]')?.closest('details');
  if (!old) return;
  old.innerHTML = summary('instrument', 'Instrument (MIDI)') + `<label>Sound <select id="inst">${soundfonts().map(f => `<option>${f}</option>`).join('')}<option value="osc">Oscillator</option></select></label><div id="instbody"></div>`;
  const body = old.querySelector('#instbody'), inst = old.querySelector('#inst');
  inst.value = instrumentOf(t);
  inst.onchange = () => { t.instrument = inst.value; panel(); refresh(); };
  if (inst.value === 'osc') {
    body.innerHTML = layersOf(t).map((l, i) => `<div class="field"><input type="checkbox" class="switch" data-i="${i}" data-o="on" ${l.on ? 'checked' : ''}>
      <select data-i="${i}" data-o="wave">${['sine', 'square', 'sawtooth', 'triangle'].map(w => `<option ${w === l.wave ? 'selected' : ''}>${w}</option>`).join('')}</select></div>
      <label>Detune (cents)<input type="range" data-i="${i}" data-o="detune" min="-1200" max="1200" step="1" value="${l.detune}"></label>
      <label>Level<input type="range" data-i="${i}" data-o="level" min="0" max="1" step="0.01" value="${l.level}"></label>`).join('');
  } else {
    body.innerHTML = `<label>Program (-1 = from MIDI) <input type="number" id="prog" min="-1" max="127" value="${t.program ?? -1}"></label><label>Drum kit <input type="checkbox" class="switch" id="drums" ${t.drums ? 'checked' : ''}></label>`;
    body.querySelector('#prog').onchange = e => { t.program = Math.max(-1, Math.min(127, Number(e.target.value))); refresh(); };
    body.querySelector('#drums').onchange = e => { t.drums = e.target.checked; refresh(); };
  }
  body.querySelectorAll('[data-o]').forEach(el => el.onchange = () => {
    layersOf(t)[el.dataset.i][el.dataset.o] = el.type === 'checkbox' ? el.checked : el.dataset.o === 'wave' ? el.value : Number(el.value);
    refresh();
  });
  const edit = old.appendChild(document.createElement('button'));
  edit.textContent = 'Event Editor (CC)';
  edit.onclick = () => eventEditor(t);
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
