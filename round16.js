// recent projects, dragging tracks and clips between tracks, piano roll note preview
let lastProject = null;
setInterval(() => {
  if (projectPath && projectPath !== lastProject) ipcRenderer.send('recent-add', projectPath);
  lastProject = projectPath;
}, 500);

// drag a track header to reorder
function makeDraggable() {
  document.querySelectorAll('#stage .track').forEach((rowEl, i) => {
    const head = rowEl.querySelector('.head');
    head.draggable = true;
    head.ondragstart = e => e.dataTransfer.setData('text/track', i);
    rowEl.addEventListener('drop', e => {
      const from = e.dataTransfer.getData('text/track');
      if (from === '') return; // files are handled elsewhere
      e.preventDefault(); e.stopPropagation();
      const was = !!playing; stop();
      const active = tracks[cur];
      tracks.splice(i, 0, ...tracks.splice(Number(from), 1));
      cur = tracks.indexOf(active);
      render(); if (was) run(play)();
    });
  });
}
const render16 = render;
render = () => { render16(); makeDraggable(); };

// drop a clip on another track to move it there
let dragged = null;
$('stage').addEventListener('pointerdown', e => {
  const clip = e.target.closest('.clip')?.clip;
  dragged = clip && e.button === 0 && !e.target.closest('.trim') ? { clip, y: e.clientY } : null;
}, true);
addEventListener('pointerup', e => {
  if (!dragged || Math.abs(e.clientY - dragged.y) < 20) return dragged = null;
  const rows = [...document.querySelectorAll('#stage .track')];
  const to = rows.findIndex(r => { const b = r.getBoundingClientRect(); return e.clientY >= b.top && e.clientY < b.bottom; });
  const from = tracks.findIndex(t => t.clips.includes(dragged.clip));
  dragged = null;
  if (to < 0 || from < 0 || to === from) return;
  const list = tracks.flatMap((t, i) => t.clips.filter(c => picked.has(c)).map(c => [c, i]));
  const shift = Math.max(to - from, -Math.min(...list.map(x => x[1])));
  for (const [c, i] of list) {
    while (tracks.length <= i + shift) tracks.push(newTrack());
    tracks[i].clips.splice(tracks[i].clips.indexOf(c), 1);
    tracks[i + shift].clips.push(c);
  }
  cur = to;
  setTimeout(() => { render(); refresh(); });
}, true);

// piano roll preview: the SoundFont notes are rendered once, a tone plays until ready
const LOW = 24, HIGH = 108, banks = new Map();
function previewer(clip) {
  const t = tracks.find(t => t.clips.includes(clip)), sf = instrumentOf(t);
  const key = [sf, t.program, t.drums].join('|');
  let bank = banks.get(key) || null, sounding = null;
  if (sf !== 'osc' && !bank) (async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'keys-')), job = path.join(dir, 'job.json'), out = path.join(dir, 'out.raw');
    const first = clip.notes[0] || {};
    const notes = Array.from({ length: HIGH - LOW + 1 }, (_, i) => ({ t: i, d: 0.6, n: LOW + i, v: 0.8, ch: first.ch || 0, p: first.p || 0 }));
    try {
      await fs.promises.writeFile(job, JSON.stringify({ soundfont: path.join(SF_DIR, sf), sampleRate: ctx.sampleRate, notes, cc: [], program: t.program ?? -1, drums: !!t.drums, seconds: notes.length }));
      await new Promise((ok, no) => execFile(process.execPath, [path.join(__dirname, 'synth-render.mjs'), job, out], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }, err => err ? no(err) : ok()));
      const raw = await fs.promises.readFile(out), data = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
      bank = ctx.createBuffer(2, data.length / 2, ctx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = bank.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = data[i * 2 + c]; }
      banks.set(key, bank);
    } finally { await fs.promises.rm(dir, { recursive: true, force: true }); }
  })().catch(e => status('Preview: ' + e.message));
  return pitch => {
    ctx.resume();
    try { sounding?.stop(); } catch {}
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    if (bank && pitch >= LOW && pitch <= HIGH) {
      sounding = ctx.createBufferSource(); sounding.buffer = bank; sounding.connect(gain);
      sounding.start(0, pitch - LOW, 0.9);
    } else {
      sounding = ctx.createOscillator(); sounding.type = t.wave || 'triangle';
      sounding.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
      gain.gain.setValueAtTime(0.2, ctx.currentTime); gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.4);
      sounding.connect(gain); sounding.start(); sounding.stop(ctx.currentTime + 0.4);
    }
  };
}
render();
