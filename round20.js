// follow-scroll, loop, drag highlights, MIDI clip options, keyframes in the piano roll
let looping = false;
const loopRange = () => {
  const c = chosen();
  return c.length ? [Math.min(...c.map(x => x.start)), Math.max(...c.map(x => x.start + x.dur))] : [0, end()];
};
const loopBtn = document.createElement('button');
loopBtn.id = 'loop'; loopBtn.textContent = '⟲ Loop'; loopBtn.title = 'Loop the selected clips, or the whole project (L)';
$('play').after(loopBtn);
let range = null;
loopBtn.onclick = () => { looping = !looping; range = looping ? loopRange() : null; loopBtn.classList.toggle('on', looping); };
KEYS.KeyL = 'loop';
const move20 = moveHead;
moveHead = () => {
  move20();
  if (!playing) return;
  if (looping && range && range[1] > range[0] && head >= range[1] - 0.03 && !recorder) { head = range[0]; stop(); run(play)(); return; }
  const view = $('stage'), x = head * PX, visible = view.clientWidth - 130;
  if (x > view.scrollLeft + visible * 0.9 || x < view.scrollLeft) view.scrollLeft = Math.max(0, x - visible * 0.1);
};

// highlight where a dragged file, clip or track will land
let marked = null;
const mark = (el, cls) => { marked?.classList.remove('drop-on', 'drop-line'); marked = el; el?.classList.add(cls); };
const trackAt = y => [...document.querySelectorAll('#stage .track')].find(r => { const b = r.getBoundingClientRect(); return y >= b.top && y < b.bottom; });
addEventListener('dragover', e => mark(trackAt(e.clientY) || $('stage'), e.dataTransfer.types.includes('text/track') ? 'drop-line' : 'drop-on'));
addEventListener('drop', () => mark(null), true);
addEventListener('dragend', () => mark(null));
addEventListener('dragleave', e => { if (!e.relatedTarget) mark(null); });
addEventListener('pointermove', e => { if (dragged && Math.abs(e.clientY - dragged.y) >= 20) mark(trackAt(e.clientY), 'drop-on'); });
addEventListener('pointerup', () => mark(null), true);

// MIDI clip options on the right-click menu
const editNotes = change => { for (const c of chosen().filter(c => c.notes)) c.notes = c.notes.map(n => change({ ...n })); render(); refresh(); };
$('stage').addEventListener('contextmenu', e => {
  const menu = $('ctxmenu'), lane = e.target.closest('.track .lane');
  if (!menu || !lane) return;
  const clip = e.target.closest('.clip')?.clip, grid = tempo().beat / 4;
  const items = clip?.notes ? [
    ['Octave up', () => editNotes(n => ({ ...n, n: Math.min(127, n.n + 12) }))],
    ['Octave down', () => editNotes(n => ({ ...n, n: Math.max(0, n.n - 12) }))],
    ['Quantize 1/4 beat', () => editNotes(n => ({ ...n, t: Math.round(n.t / grid) * grid }))]
  ] : clip ? [] : [['New MIDI clip', () => {
    const start = snapTime((e.clientX - lane.getBoundingClientRect().left) / PX), c = { notes: [], name: 'MIDI', start, offset: 0, dur: tempo().bar * 2 };
    tracks[cur].clips.push(c); render(); pianoRoll(c);
  }]];
  for (const [label, action] of items) {
    const b = menu.appendChild(document.createElement('button'));
    b.textContent = label; b.onclick = () => { menu.remove(); action(); };
  }
  menu.style.top = Math.max(0, Math.min(parseFloat(menu.style.top), innerHeight - menu.offsetHeight - 8)) + 'px';
});

// keyframe lane under the piano roll: velocity and MIDI controller events
const EVENTS = [['v', 'Velocity'], [1, 'Modulation (CC1)'], [7, 'Volume (CC7)'], [10, 'Pan (CC10)'], [11, 'Expression (CC11)'], [64, 'Sustain (CC64)']];
function keyframes(d, clip, notes, cc, W) {
  const H = 90, view = d.querySelector('#rollview'), box = document.createElement('div');
  box.innerHTML = `<label>Events <select id="evkind">${EVENTS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label><div id="evview"><svg height="${H}" width="${parseFloat(d.querySelector('#rollgrid').style.width) + 40}"></svg></div>`;
  view.after(box);
  const svg = box.querySelector('svg'), kind = box.querySelector('select'), y = v => 6 + (1 - v / 127) * (H - 12);
  view.addEventListener('scroll', () => box.querySelector('#evview').scrollLeft = view.scrollLeft);
  const items = () => kind.value === 'v' ? notes.map(n => ({ t: n.t, v: n.v * 127, note: n })) : cc.filter(e => e.c === Number(kind.value));
  const graph = () => [0, 64, 127].map(v => `<line x1="40" x2="100%" y1="${y(v)}" y2="${y(v)}"/><text x="4" y="${y(v) + 3}">${v}</text>`).join('') +
    `<polyline points="${items().sort((a, b) => a.t - b.t).map(p => `${40 + p.t * W},${y(p.v)}`).join(' ')}"/>`;
  const paint = () => svg.innerHTML = graph() + items().map((p, i) => `<path data-i="${i}" d="M${40 + p.t * W} ${y(p.v) - 6}l6 6l-6 6l-6-6z"><title>${Math.round(p.v)}</title></path>`).join('');
  const read = e => { const r = svg.getBoundingClientRect(); return { t: rollSnap(d, (e.clientX - r.left - 40) / W), v: Math.round(Math.max(0, Math.min(127, (1 - (e.clientY - r.top - 6) / (H - 12)) * 127))) }; };
  svg.onpointerdown = e => {
    if (e.button !== 0) return;
    let p = items()[e.target.dataset.i];
    if (!p) return;
    svg.setPointerCapture(e.pointerId);
    svg.onpointermove = m => {
      const at = read(m);
      if (p.note) p.note.v = Math.max(1, at.v) / 127; else Object.assign(p, at);
      paint(); if (p.note) p = items()[e.target.dataset.i] || p;
    };
    svg.onpointerup = () => svg.onpointermove = null;
  };
  svg.ondblclick = e => { if (kind.value !== 'v' && e.target === svg) { cc.push({ ...read(e), c: Number(kind.value) }); paint(); } };
  svg.oncontextmenu = e => { e.preventDefault(); const p = items()[e.target.dataset.i]; if (p && !p.note) { cc.splice(cc.indexOf(p), 1); paint(); } };
  kind.onchange = paint; paint();
}
