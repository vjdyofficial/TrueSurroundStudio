// timecode formats, snap grid, MIDI channel picker, piano roll
const prefs = () => JSON.parse(localStorage.getItem('settings') || '{}');
const pad2 = n => String(Math.floor(n)).padStart(2, '0');
function timecode(sec) {
  const s = prefs(), mode = s.timecode || 'default', fps = Number(s.fps) || 30;
  const hms = t => `${pad2(t / 3600)}:${pad2(t / 60 % 60)}:${pad2(t % 60)}`;
  const frames = rate => `${hms(sec)}:${pad2((sec % 1) * rate)}`;
  if (mode === 'hours') return `${hms(sec)}.${pad2((sec % 1) * 100)}`;
  if (mode === 'ms') return `${hms(sec)}.${String(Math.floor((sec % 1) * 1000)).padStart(3, '0')}`;
  if (mode === 'smpte') return frames(30);
  if (mode === 'fps') return frames(fps);
  if (mode === 'frames') return String(Math.floor(sec * fps));
  if (mode === 'isdbt') { // 29.97 fps drop frame
    let f = Math.floor(sec * 30000 / 1001);
    const tens = Math.floor(f / 17982), rest = f % 17982;
    f += 18 * tens + (rest > 1 ? 2 * Math.floor((rest - 2) / 1798) : 0);
    return `${pad2(f / 108000)}:${pad2(f / 1800 % 60)}:${pad2(f / 30 % 60)};${pad2(f % 30)}`;
  }
  if (mode === 'beats') { const { beat } = tempo(); return `${barLabel(sec)}.${pad2((sec / beat % 1) * 100)}`; }
  return `${pad2(sec / 60)}:${(sec % 60).toFixed(2).padStart(5, '0')}`;
}
clock = () => $('clock').textContent = timecode(head);
const autoGrid = gridStep;
gridStep = () => {
  const { beat, bar } = tempo(), s = prefs();
  return { bar, beat, half: beat / 2, quarter: beat / 4, second: 1, frame: 1 / (Number(s.fps) || 30) }[s.grid] || autoGrid();
};
ipcRenderer.on('settings-changed', () => { render(); panel(); });

async function importMidiFile(file) {
  const parts = parseMidi(await fs.promises.readFile(file)), channels = new Map();
  for (const n of parts.flat()) (channels.get(n.ch) || channels.set(n.ch, []).get(n.ch)).push(n);
  const d = document.body.appendChild(document.createElement('dialog'));
  d.innerHTML = `<form method="dialog"><h4>MIDI channels</h4>${[...channels].sort((a, b) => a[0] - b[0]).map(([ch, notes]) =>
    `<label>Channel ${ch + 1}${ch === 9 ? ' (drums)' : ''}, program ${notes[0].p}, ${notes.length} notes <input type="checkbox" class="switch" value="${ch}" checked></label>`).join('')}<button value="ok">Import</button> <button value="">Cancel</button></form>`;
  d.showModal();
  await new Promise(done => d.onclose = done);
  const picks = d.returnValue === 'ok' ? [...d.querySelectorAll('input:checked')].map(i => Number(i.value)) : [];
  d.remove();
  for (const ch of picks) {
    const notes = channels.get(ch).sort((a, b) => a.t - b.t), t = newTrack();
    t.name = `${path.basename(file)} ch ${ch + 1}`; t.drums = ch === 9;
    t.clips.push({ notes, cc: parts.cc.filter(e => e.ch === ch).map(({ t, c, v }) => ({ t, c, v })), name: t.name, start: head, offset: 0, dur: notes.reduce((m, n) => Math.max(m, n.t + n.d), 0) });
    cur = tracks.push(t) - 1;
  }
  render(); refresh();
}
$('midi').onclick = run(async () => { const r = await pick('MIDI', ['mid', 'midi']); if (!r.canceled) await importMidiFile(r.filePaths[0]); });

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function pianoRoll(clip) {
  const notes = clip.notes.map(n => ({ ...n })), cc = (clip.cc || []).map(e => ({ ...e })), W = 120, H = 12;
  const length = Math.max(clip.offset + clip.dur, ...notes.map(n => n.t + n.d)) + 2;
  const d = document.body.appendChild(document.createElement('dialog'));
  document.getElementById('roll')?.remove();
  d.id = 'roll';
  d.innerHTML = `<h4>Piano Roll</h4><label>Snap <select id="rollsnap"><option value="0">Off</option><option value="1">1 beat</option><option value="0.5">1/2 beat</option><option value="0.25" selected>1/4 beat</option><option value="0.125">1/8 beat</option></select></label><small>Double-click to add, drag to move, drag the right edge to resize, right-click to delete</small>
    <div id="rollview"><div id="rollkeys">${Array.from({ length: 128 }, (_, i) => `<div>${NAMES[(127 - i) % 12]}${Math.floor((127 - i) / 12) - 1}</div>`).join('')}</div>
    <div id="rollgrid" style="width:${length * W}px;height:${128 * H}px"></div></div><button id="rollplay">▶ Apply and play</button> <button id="rollbig">Expand</button> <button id="rollok">Apply</button> <button id="rollno">Close</button>`;
  const grid = d.querySelector('#rollgrid');
  grid.style.backgroundSize = `${tempo().beat * W}px ${H}px`;
  const step = () => tempo().beat * Number(d.querySelector('#rollsnap').value);
  const snapped = v => step() ? Math.round(v / step()) * step() : v;
  const hear = previewer(clip);
  d.querySelector('#rollkeys').onpointerdown = e => { const i = [...e.currentTarget.children].indexOf(e.target); if (i >= 0) hear(127 - i); };
  const place = (el, n) => el.style.cssText = `left:${n.t * W}px;top:${(127 - n.n) * H}px;width:${Math.max(4, n.d * W)}px`;
  const add = n => {
    const el = grid.appendChild(document.createElement('div'));
    place(el, n);
    el.onpointerdown = e => {
      if (e.button !== 0) return;
      const resize = e.offsetX > el.offsetWidth - 7, x = e.clientX, y = e.clientY, from = { ...n };
      el.setPointerCapture(e.pointerId); hear(n.n);
      let heard = n.n;
      el.onpointermove = m => {
        const dt = (m.clientX - x) / W;
        if (resize) n.d = Math.max(step() || 0.03, snapped(from.t + from.d + dt) - n.t);
        else { n.t = Math.max(0, snapped(from.t + dt)); n.n = Math.max(0, Math.min(127, from.n - Math.round((m.clientY - y) / H))); }
        place(el, n);
        if (n.n !== heard) hear(heard = n.n);
      };
      el.onpointerup = () => el.onpointermove = null;
    };
    el.oncontextmenu = e => { e.preventDefault(); notes.splice(notes.indexOf(n), 1); el.remove(); };
  };
  notes.forEach(add);
  grid.ondblclick = e => {
    if (e.target !== grid) return;
    const n = { t: step() ? Math.floor(e.offsetX / W / step()) * step() : e.offsetX / W, d: step() || tempo().beat, n: 127 - Math.floor(e.offsetY / H), v: 0.8, ch: notes[0]?.ch || 0, p: notes[0]?.p || 0 };
    notes.push(n); add(n); hear(n.n);
  };
  d.querySelector('#rollok').onclick = () => {
    clip.notes = notes.sort((a, b) => a.t - b.t);
    clip.cc = cc.sort((a, b) => a.t - b.t);
    clip.dur = Math.max(clip.dur, ...notes.map(n => n.t + n.d - clip.offset));
    d.close(); render(); refresh();
  };
  d.querySelector('#rollbig').onclick = () => d.classList.toggle('big');
  d.querySelector('#rollplay').onclick = () => { d.querySelector('#rollok').onclick(); stop(); head = clip.start; run(play)(); };
  d.querySelector('#rollno').onclick = () => d.close();
  d.onclose = () => d.remove();
  document.body.appendChild(d); d.show();
  keyframes(d, clip, notes, cc, W);
  const view = d.querySelector('#rollview');
  view.scrollTop = (127 - (notes[0]?.n ?? 60)) * H - view.clientHeight / 2;
}
$('stage').addEventListener('dblclick', e => { const c = e.target.closest('.clip')?.clip; if (c?.notes) pianoRoll(c); });
render();
