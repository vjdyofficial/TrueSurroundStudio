const { ipcRenderer } = require('electron');

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
let W = 120;
const H = 12, EV_H = 92;
const $ = id => document.getElementById(id);

function zoom(factor) {
  const wrap = $('pr_grid_wrap');
  const centerTime = (wrap.scrollLeft + wrap.clientWidth / 2) / W;
  W = Math.max(20, Math.min(480, W * factor));
  renderNotes();
  renderEvents();
  wrap.scrollLeft = Math.max(0, centerTime * W - wrap.clientWidth / 2);
  $('pr_ev_view').scrollLeft = wrap.scrollLeft;
}

let state = {
  trackIndex: 0,
  clipIndex: 0,
  clipName: 'MIDI Clip',
  bpm: 120,
  offset: 0,
  dur: 4,
  notes: [],
  cc: [],
  drumChannels: [],
  channel: 0
};

const beatSec = () => 60 / (state.bpm || 120);
const snapSec = () => beatSec() * Number($('pr_snap').value);
const snap = v => {
  const s = snapSec();
  return Math.max(0, s ? Math.round(v / s) * s : v);
};

// Undo / Redo history stack
let historyPast = [], historyFuture = [], lastSnap = '';
const takeSnap = () => JSON.stringify({ notes: state.notes, cc: state.cc, drumChannels: state.drumChannels });
function resetHistory() {
  historyPast = [];
  historyFuture = [];
  lastSnap = takeSnap();
}
function commitHistory() {
  const now = takeSnap();
  if (now === lastSnap) return;
  historyPast.push(lastSnap);
  if (historyPast.length > 60) historyPast.shift();
  historyFuture = [];
  lastSnap = now;
}
function undo() {
  if (!historyPast.length) return;
  historyFuture.push(lastSnap);
  lastSnap = historyPast.pop();
  Object.assign(state, JSON.parse(lastSnap));
  $('pr_drum').checked = state.drumChannels.includes(state.channel);
  renderNotes(); renderEvents(); pushSync(false);
}
function redo() {
  if (!historyFuture.length) return;
  historyPast.push(lastSnap);
  lastSnap = historyFuture.pop();
  Object.assign(state, JSON.parse(lastSnap));
  $('pr_drum').checked = state.drumChannels.includes(state.channel);
  renderNotes(); renderEvents(); pushSync(false);
}

// Populate channels 1 to 16
for (let i = 0; i < 16; i++) {
  const opt = document.createElement('option');
  opt.value = i;
  opt.textContent = `Channel ${i + 1}${i === 9 ? ' (GM Drums)' : ''}`;
  $('pr_ch').appendChild(opt);
}

// Populate piano keys
const keysEl = $('pr_keys');
for (let i = 0; i < 128; i++) {
  const note = 127 - i;
  const name = NAMES[note % 12];
  const div = document.createElement('div');
  div.textContent = `${name}${Math.floor(note / 12) - 1}`;
  if (name.includes('#')) div.className = 'sharp';
  div.onpointerdown = () => ipcRenderer.send('piano-roll-preview', {
    trackIndex: state.trackIndex,
    note,
    channel: state.channel,
    drum: $('pr_drum').checked
  });
  keysEl.appendChild(div);
}

function eventMeta(kind) {
  if (kind === 'pitch') return { min: 0, max: 16383, mid: 8192, def: 8192 };
  if (kind === 'v') return { min: 0, max: 127, mid: 64, def: 100 };
  if (kind === '10') return { min: 0, max: 127, mid: 64, def: 64 };
  return { min: 0, max: 127, mid: 64, def: 100 };
}

function visibleNotes() {
  return state.notes.filter(n => (n.ch ?? 0) === state.channel);
}

function visibleEvents(kind) {
  if (kind === 'v') {
    return visibleNotes().map(n => ({ t: n.t, v: Math.round((n.v ?? 0.8) * 127), note: n }));
  }
  if (kind === 'program') {
    return state.cc.filter(e => e.type === 'program' && (e.ch ?? 0) === state.channel);
  }
  if (kind === 'pitch') {
    return state.cc.filter(e => e.type === 'pitch' && (e.ch ?? 0) === state.channel);
  }
  const ccNum = Number(kind);
  return state.cc.filter(e => !e.type && e.c === ccNum && (e.ch ?? 0) === state.channel);
}

function renderNotes() {
  const grid = $('pr_grid');
  const wrap = $('pr_grid_wrap');
  const canvas = $('pr_canvas');
  const maxT = state.notes.reduce(
    (end, n) => Math.max(end, n.t + n.d),
    Math.max(state.offset + state.dur, 4)
  ) + 2;
  grid.style.width = `${maxT * W}px`;
  grid.style.height = `${128 * H}px`;
  grid.style.backgroundSize = `${beatSec() * W}px ${H}px`;
  const width = Math.max(1, Math.min(wrap.clientWidth - keysEl.offsetWidth, maxT * W));
  const height = Math.max(1, Math.min(wrap.clientHeight, 128 * H));
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  if (canvas.width !== Math.ceil(width * dpr) || canvas.height !== Math.ceil(height * dpr)) {
    canvas.width = Math.ceil(width * dpr);
    canvas.height = Math.ceil(height * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#789';
  ctx.strokeStyle = '#0006';

  for (const n of visibleNotes()) {
    const x = n.t * W - wrap.scrollLeft;
    const y = (127 - n.n) * H - wrap.scrollTop;
    const noteWidth = Math.max(4, n.d * W);
    if (x + noteWidth < 0 || x > width || y + 11 < 0 || y > height) continue;
    ctx.beginPath();
    ctx.roundRect(x, y, noteWidth, 11, 2);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x + noteWidth - 2, y + 2);
    ctx.lineTo(x + noteWidth - 2, y + 9);
    ctx.stroke();
  }
}

function noteAt(x, y) {
  const worldX = x + $('pr_grid_wrap').scrollLeft;
  const worldY = y + $('pr_grid_wrap').scrollTop;
  return visibleNotes().slice().reverse().find(n =>
    worldX >= n.t * W && worldX <= n.t * W + Math.max(4, n.d * W) &&
    worldY >= (127 - n.n) * H && worldY <= (127 - n.n) * H + 11
  );
}

const noteCanvas = $('pr_canvas');
noteCanvas.onpointerdown = e => {
  const rect = noteCanvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const n = noteAt(x, y);

  if (e.button === 2) {
    if (!n) return;
    e.preventDefault();
    state.notes.splice(state.notes.indexOf(n), 1);
    renderNotes();
    renderEvents();
    pushSync();
    return;
  }
  if (e.button !== 0) return;

  if (!n) {
    const wrap = $('pr_grid_wrap');
    const note = {
      t: snap((x + wrap.scrollLeft) / W),
      d: snapSec() || beatSec(),
      n: Math.max(0, Math.min(127, 127 - Math.floor((y + wrap.scrollTop) / H))),
      v: 0.8,
      ch: state.channel,
      p: 0
    };
    state.notes.push(note);
    ipcRenderer.send('piano-roll-preview', {
      trackIndex: state.trackIndex,
      note: note.n,
      channel: state.channel,
      drum: $('pr_drum').checked
    });
    renderNotes();
    renderEvents();
    pushSync();
    return;
  }

  if (e.shiftKey) {
    const dup = { ...n, t: snap(n.t + n.d) };
    state.notes.push(dup);
    ipcRenderer.send('piano-roll-preview', {
      trackIndex: state.trackIndex,
      note: dup.n,
      channel: state.channel,
      drum: $('pr_drum').checked
    });
    renderNotes();
    renderEvents();
    pushSync();
    $('pr_status').textContent = `Duplicated note • ${visibleNotes().length} notes on Ch ${state.channel + 1}`;
    return;
  }

  const worldX = x + $('pr_grid_wrap').scrollLeft;
  const resize = worldX - n.t * W > Math.max(4, n.d * W) - 7;
  const sx = e.clientX, sy = e.clientY;
  const orig = { ...n };
  noteCanvas.setPointerCapture(e.pointerId);
  ipcRenderer.send('piano-roll-preview', {
    trackIndex: state.trackIndex,
    note: n.n,
    channel: state.channel,
    drum: $('pr_drum').checked
  });
  noteCanvas.onpointermove = m => {
    const dt = (m.clientX - sx) / W;
    if (resize) n.d = Math.max(snapSec() || 0.03, snap(orig.t + orig.d + dt) - n.t);
    else {
      n.t = snap(orig.t + dt);
      n.n = Math.max(0, Math.min(127, orig.n - Math.round((m.clientY - sy) / H)));
    }
    renderNotes();
  };
  const finishDrag = () => {
    noteCanvas.onpointermove = null;
    noteCanvas.onpointerup = null;
    noteCanvas.onpointercancel = null;
    renderEvents();
    pushSync();
  };
  noteCanvas.onpointerup = finishDrag;
  noteCanvas.onpointercancel = finishDrag;
};

noteCanvas.oncontextmenu = e => e.preventDefault();

$('pr_grid_wrap').addEventListener('scroll', renderNotes);
window.addEventListener('resize', renderNotes);

function renderEvents() {
  const kind = $('pr_ev_kind').value;
  const meta = eventMeta(kind);
  const view = $('pr_ev_view');
  const content = $('pr_ev_content');
  const canvas = $('pr_ev_canvas');
  const contentWidth = (parseFloat($('pr_grid').style.width) || 1200) + 44;
  const width = Math.max(1, Math.min(view.clientWidth, contentWidth));
  const dpr = window.devicePixelRatio || 1;
  content.style.width = `${contentWidth}px`;
  canvas.style.width = `${width}px`;
  if (canvas.width !== Math.ceil(width * dpr) || canvas.height !== Math.ceil(EV_H * dpr)) {
    canvas.width = Math.ceil(width * dpr);
    canvas.height = Math.ceil(EV_H * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, EV_H);

  const y = v => 8 + (1 - (v - meta.min) / (meta.max - meta.min)) * (EV_H - 16);
  const list = visibleEvents(kind).sort((a, b) => a.t - b.t);
  const offsetX = view.scrollLeft;
  const colors = getComputedStyle(document.documentElement);
  const gridColor = colors.getPropertyValue('--line').trim() || '#555';
  const accentColor = colors.getPropertyValue('--accent').trim() || '#789';
  const mutedColor = colors.getPropertyValue('--muted').trim() || '#999';

  ctx.strokeStyle = gridColor;
  ctx.fillStyle = mutedColor;
  ctx.font = '9px system-ui, sans-serif';
  ctx.textBaseline = 'alphabetic';
  for (const value of [meta.min, meta.mid, meta.max]) {
    const py = y(value);
    ctx.beginPath();
    ctx.moveTo(44 - offsetX, py);
    ctx.lineTo(width, py);
    ctx.stroke();
    ctx.fillText(String(value), 4 - offsetX, py + 3);
  }

  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 2;
  if (list.length) {
    ctx.beginPath();
    const firstX = 44 + list[0].t * W - offsetX;
    let py = y(list[0].v);
    ctx.moveTo(firstX, py);
    for (let i = 1; i < list.length; i++) {
      const nextX = 44 + list[i].t * W - offsetX;
      const nextY = y(list[i].v);
      ctx.lineTo(nextX, py);
      ctx.lineTo(nextX, nextY);
      py = nextY;
    }
    ctx.stroke();
  }

  const showVal = kind === 'program' || kind === '0';
  ctx.fillStyle = accentColor;
  for (const p of list) {
    const px = 44 + p.t * W - offsetX;
    const py = y(p.v);
    ctx.beginPath();
    ctx.moveTo(px, py - 6);
    ctx.lineTo(px + 6, py);
    ctx.lineTo(px, py + 6);
    ctx.lineTo(px - 6, py);
    ctx.closePath();
    ctx.fill();
    if (showVal) {
      ctx.fillStyle = mutedColor;
      ctx.fillText(String(p.v), px + 9, py + 3);
      ctx.fillStyle = accentColor;
    }
  }

  const read = e => {
    const r = canvas.getBoundingClientRect();
    const t = snap(Math.max(0, (e.clientX - r.left + view.scrollLeft - 44) / W));
    const norm = Math.max(0, Math.min(1, 1 - (e.clientY - r.top - 8) / (EV_H - 16)));
    return { t, v: Math.round(meta.min + norm * (meta.max - meta.min)) };
  };

  const eventAt = e => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const yAt = e.clientY - r.top;
    return list.slice().reverse().find(p => {
      const px = 44 + p.t * W - view.scrollLeft;
      const py = y(p.v);
      return Math.abs(x - px) + Math.abs(yAt - py) <= 12;
    });
  };

  canvas.onpointerdown = e => {
    if (e.button !== 0) return;
    const p = eventAt(e);
    if (!p) return;
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = m => {
      const at = read(m);
      if (p.note) p.note.v = Math.max(1, at.v) / 127;
      else { p.t = at.t; p.v = at.v; }
      renderEvents();
    };
    const finishDrag = () => {
      canvas.onpointermove = null;
      canvas.onpointerup = null;
      canvas.onpointercancel = null;
      pushSync();
    };
    canvas.onpointerup = finishDrag;
    canvas.onpointercancel = finishDrag;
  };

  canvas.ondblclick = e => {
    if (kind === 'v' || eventAt(e)) return;
    const at = read(e);
    addEventAt(kind, at.t, at.v);
  };

  canvas.oncontextmenu = e => {
    e.preventDefault();
    if (kind === 'v') return;
    const p = eventAt(e);
    if (!p) return;
    state.cc.splice(state.cc.indexOf(p), 1);
    renderEvents();
    pushSync();
  };
}

$('pr_ev_view').addEventListener('scroll', renderEvents);
window.addEventListener('resize', renderEvents);

function addEventAt(kind, t, v) {
  const ch = state.channel;
  const meta = eventMeta(kind);
  const val = Math.max(meta.min, Math.min(meta.max, Math.round(v)));
  if (kind === 'program') {
    const old = state.cc.find(e => e.type === 'program' && (e.ch ?? 0) === ch && Math.abs(e.t - t) < 0.005);
    if (old) old.v = val; else state.cc.push({ type: 'program', ch, t, v: val });
  } else if (kind === 'pitch') {
    const old = state.cc.find(e => e.type === 'pitch' && (e.ch ?? 0) === ch && Math.abs(e.t - t) < 0.005);
    if (old) old.v = val; else state.cc.push({ type: 'pitch', ch, t, v: val });
  } else {
    const c = Number(kind);
    const old = state.cc.find(e => !e.type && e.c === c && (e.ch ?? 0) === ch && Math.abs(e.t - t) < 0.005);
    if (old) old.v = val; else state.cc.push({ ch, c, t, v: val });
  }
  renderEvents();
  pushSync();
}

function syncEventControls() {
  const kind = $('pr_ev_kind').value;
  const meta = eventMeta(kind);
  const input = $('pr_ev_val');
  input.min = meta.min;
  input.max = meta.max;
  input.value = meta.def;
  $('pr_ev_add').disabled = kind === 'v';
}

function pushSync(record = true) {
  if (record) commitHistory();
  ipcRenderer.send('piano-roll-save', {
    trackIndex: state.trackIndex,
    clipIndex: state.clipIndex,
    notes: state.notes,
    cc: state.cc,
    drumChannels: state.drumChannels
  });
  $('pr_status').textContent = `Saved • ${visibleNotes().length} notes on Ch ${state.channel + 1}`;
}

$('pr_grid_wrap').addEventListener('scroll', () => {
  $('pr_ev_view').scrollLeft = $('pr_grid_wrap').scrollLeft;
});

$('pr_ch').onchange = () => {
  state.channel = Number($('pr_ch').value);
  $('pr_drum').checked = state.drumChannels.includes(state.channel);
  renderNotes();
  renderEvents();
  $('pr_status').textContent = `Editing Channel ${state.channel + 1}`;
};

$('pr_drum').onchange = () => {
  const set = new Set(state.drumChannels);
  if ($('pr_drum').checked) set.add(state.channel);
  else set.delete(state.channel);
  state.drumChannels = [...set].sort((a, b) => a - b);
  pushSync();
};

$('pr_snap').onchange = () => {};
$('pr_ev_kind').onchange = () => { syncEventControls(); renderEvents(); };
$('pr_ev_time').oninput = () => { $('pr_ev_add').textContent = `+ Add at ${Number($('pr_ev_time').value || 0).toFixed(2)}s`; };
$('pr_ev_add').onclick = () => {
  const kind = $('pr_ev_kind').value;
  if (kind === 'v') return;
  addEventAt(kind, Math.max(0, Number($('pr_ev_time').value) || 0), Number($('pr_ev_val').value) || 0);
};
$('pr_apply').onclick = () => pushSync();
$('pr_close').onclick = () => window.close();
$('pr_play').onclick = () => ipcRenderer.send('piano-roll-transport', 'toggle');
$('pr_stop').onclick = () => ipcRenderer.send('piano-roll-transport', 'stop');
$('pr_undo').onclick = undo;
$('pr_redo').onclick = redo;
$('pr_zout').onclick = () => zoom(1 / 1.3);
$('pr_zin').onclick = () => zoom(1.3);

$('pr_grid_wrap').addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2);
}, { passive: false });

window.addEventListener('keydown', e => {
  if (e.target.matches('input, select, textarea')) return;
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
  } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
    e.preventDefault();
    redo();
  } else if ((e.ctrlKey || e.metaKey) && e.code === 'Equal') {
    e.preventDefault();
    zoom(1.3);
  } else if ((e.ctrlKey || e.metaKey) && e.code === 'Minus') {
    e.preventDefault();
    zoom(1 / 1.3);
  } else if (e.code === 'Space') {
    e.preventDefault();
    ipcRenderer.send('piano-roll-transport', 'toggle');
  } else if (e.code === 'Enter') {
    e.preventDefault();
    ipcRenderer.send('piano-roll-transport', 'stop');
  }
});

ipcRenderer.on('piano-roll-data', (_e, data) => {
  state = {
    trackIndex: data.trackIndex ?? 0,
    clipIndex: data.clipIndex ?? 0,
    clipName: data.clipName || 'MIDI Clip',
    bpm: data.bpm || 120,
    offset: data.offset || 0,
    dur: data.dur || 4,
    notes: Array.isArray(data.notes) ? data.notes : [],
    cc: Array.isArray(data.cc) ? data.cc : [],
    drumChannels: Array.isArray(data.drumChannels) ? data.drumChannels : (data.drums ? [9] : []),
    channel: data.notes?.[0]?.ch ?? 0
  };
  resetHistory();
  document.title = `Piano Roll — ${state.clipName}`;
  $('pr_title').textContent = `Piano Roll — ${state.clipName}`;
  $('pr_ch').value = String(state.channel);
  $('pr_drum').checked = state.drumChannels.includes(state.channel);
  syncEventControls();
  renderNotes();
  renderEvents();
  const wrap = $('pr_grid_wrap');
  const firstNote = visibleNotes()[0]?.n ?? 60;
  wrap.scrollTop = (127 - firstNote) * H - wrap.clientHeight / 2;
  $('pr_status').textContent = `Loaded • ${state.notes.length} total notes`;
});
