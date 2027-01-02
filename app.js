// snapped row size presets: Small, Default, Big (defined at very start so all render hooks can use them)
const ROW_PRESETS = {
  track: [['Small', 44], ['Default', 96], ['Big', 168]],
  fx: [['Small', 44], ['Default', 68], ['Big', 112]],
  master: [['Small', 40], ['Default', 60], ['Big', 120]]
};
const rowPresetHeight = (group = 'track') => {
  const pref = (prefs().trackSize || 'default').toLowerCase();
  const hit = ROW_PRESETS[group].find(([name]) => name.toLowerCase() === pref);
  return hit ? hit[1] : ROW_PRESETS[group][1][1];
};
function snapRowHeight(value, group = 'track') {
  return ROW_PRESETS[group].reduce((best, cur) => Math.abs(cur[1] - value) < Math.abs(best[1] - value) ? cur : best);
}

// ==== from round8.js ====
// timecode formats, timecode offset, snap grid, MIDI channel picker, piano roll
const pad2 = n => String(Math.floor(n)).padStart(2, '0');
function timecode(sec) {
  const s = prefs(), mode = s.timecode || 'default', fps = Number(s.fps) || 30;
  const offset = Number(s.timecodeOffset) || 0;
  const raw = sec + offset, neg = raw < 0 ? '-' : '';
  sec = Math.abs(raw);
  const hms = t => `${pad2(t / 3600)}:${pad2(t / 60 % 60)}:${pad2(t % 60)}`;
  const frames = rate => `${neg}${hms(sec)}:${pad2((sec % 1) * rate)}`;
  if (mode === 'hours') return `${neg}${hms(sec)}.${pad2((sec % 1) * 100)}`;
  if (mode === 'ms') return `${neg}${hms(sec)}.${String(Math.floor((sec % 1) * 1000)).padStart(3, '0')}`;
  if (mode === 'smpte') return frames(30);
  if (mode === 'fps') return frames(fps);
  if (mode === 'frames') return neg + String(Math.floor(sec * fps));
  if (mode === 'isdbt') { // 29.97 fps drop frame
    let f = Math.floor(sec * 30000 / 1001);
    const tens = Math.floor(f / 17982), rest = f % 17982;
    f += 18 * tens + (rest > 1 ? 2 * Math.floor((rest - 2) / 1798) : 0);
    return `${neg}${pad2(f / 108000)}:${pad2(f / 1800 % 60)}:${pad2(f / 30 % 60)};${pad2(f % 30)}`;
  }
  if (mode === 'beats') { const { beat } = tempo(); return `${neg}${barLabel(sec)}.${pad2((sec / beat % 1) * 100)}`; }
  return `${neg}${pad2(sec / 60)}:${(sec % 60).toFixed(2).padStart(5, '0')}`;
}
clock = () => {
  const mode = prefs().clockMode || 'timecode';
  if (mode === 'beats') {
    const { beat } = tempo();
    $('clock').textContent = `${barLabel(head)}.${pad2((head / beat % 1) * 100)}`;
  } else {
    $('clock').textContent = timecode(head);
  }
};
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
  if (!picks.length) return;
  const pickSet = new Set(picks);
  const notes = picks.flatMap(ch => channels.get(ch) || []).sort((a, b) => a.t - b.t);
  const cc = parts.cc.filter(e => pickSet.has(e.ch)).sort((a, b) => a.t - b.t);
  const drumChannels = pickSet.has(9) ? [9] : [];
  const t = newTrack('midi');
  const label = path.basename(file);
  t.name = label;
  t.clips.push({
    notes,
    cc,
    drumChannels,
    name: label,
    start: head,
    offset: 0,
    dur: notes.reduce((m, n) => Math.max(m, n.t + n.d), 0)
  });
  cur = tracks.push(t) - 1;
  render(); refresh();
  snack(`Imported ${notes.length} notes & ${cc.length} MIDI events (${picks.length} ch)`);
}
$('midi').onclick = run(async () => { const r = await pick('MIDI', ['mid', 'midi']); if (!r.canceled) await importMidiFile(r.filePaths[0]); });

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function pianoRoll(clip) {
  const trackIndex = tracks.findIndex(t => t.clips.includes(clip));
  if (trackIndex < 0) return;
  const clipIndex = tracks[trackIndex].clips.indexOf(clip);
  const t = tracks[trackIndex];
  ipcRenderer.send('open-piano-roll', {
    trackIndex,
    clipIndex,
    clipName: clip.name || 'MIDI Clip',
    bpm: master.bpm || 120,
    offset: clip.offset || 0,
    dur: clip.dur || 4,
    drums: !!t.drums,
    drumChannels: Array.isArray(clip.drumChannels) ? clip.drumChannels : (t.drums ? [9] : []),
    notes: (clip.notes || []).map(n => ({ ...n })),
    cc: (clip.cc || []).map(e => ({ ...e }))
  });
}
ipcRenderer.on('piano-roll-save', (_e, data) => {
  const t = tracks[data.trackIndex];
  const clip = t?.clips?.[data.clipIndex];
  if (!clip) return;
  clip.notes = data.notes || [];
  clip.cc = data.cc || [];
  clip.drumChannels = data.drumChannels || [];
  if (clip.notes.length) {
    clip.dur = Math.max(clip.dur, ...clip.notes.map(x => x.t + x.d - (clip.offset || 0)));
  }
  render();
  if (instrumentOf(t) !== 'osc' && clip.notes.length && typeof renderMidiClip === 'function') {
    run(async () => {
      $('busy').hidden = false;
      try { await renderMidiClip(t, clip); } finally { $('busy').hidden = true; status(); }
      render(); refresh();
    })();
  } else {
    refresh();
  }
});
ipcRenderer.on('piano-roll-preview', (_e, { trackIndex, note, channel, drum }) => {
  const t = tracks[trackIndex];
  if (!t) return;
  ctx.resume();
  if (instrumentOf(t) !== 'osc' && !playing) {
    getLiveSynth(t).then(entry => {
      if (!entry) return;
      const ch = drum ? 9 : (channel ?? 0);
      attachLiveSynth(entry, ctx.destination);
      entry.synth.noteOn(ch, note, 100);
      setTimeout(() => { try { entry.synth.noteOff(ch, note); } catch {} }, 380);
    }).catch(() => {});
  } else {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = t.wave || 'triangle';
    o.frequency.value = 440 * 2 ** ((note - 69) / 12);
    g.gain.setValueAtTime(0.18, ctx.currentTime);
    g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.35);
    o.connect(g).connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.35);
  }
});
$('stage').addEventListener('dblclick', e => { const c = e.target.closest('.clip')?.clip; if (c?.notes) pianoRoll(c); });
render();

// ==== from round15.js ====
// docked piano roll extras, select all, export status, FX colors, lyrics track
KEYS['mod+KeyA'] = 'selectall';
extraCommands.selectall = () => { picked.clear(); allClips().forEach(c => picked.add(c)); sel = allClips()[0] || null; paintSelection(); };

for (const id of ['new', 'undo', 'redo', 'split']) {
  const b = $(id), text = b.textContent;
  if (!b.querySelector('img')) b.innerHTML = icon(id) + `<span>${text}</span>`;
}

// export progress, right side of the status bar
const exportBox = document.body.appendChild(document.createElement('div'));
exportBox.id = 'exportstatus';
const exportState = (text = '') => exportBox.textContent = text;

// lyrics: a timeline row, written into the export as tags and an .lrc file
const lyrics = () => (master.lyrics ||= []).sort((a, b) => a.start - b.start);
const lrcTime = t => { const cs = Math.round(t * 100); return `${pad2(cs / 6000)}:${pad2(cs / 100 % 60)}.${pad2(cs % 100)}`; };
const lrcText = () => lyrics().map(l => `[${lrcTime(l.start)}]${l.text}`).join('\n');
async function editLyric(l) {
  const r = await form('Lyric line', [['text', 'Text', 'text', l.text], ['start', 'Start (s)', 'number', +l.start.toFixed(2)]]);
  if (!r) return;
  const length = l.end - l.start;
  l.text = r.text; l.start = Math.max(0, Number(r.start) || 0); l.end = l.start + length;
  if (!lyrics().includes(l)) master.lyrics.push(l);
  const lane = document.querySelector('.lyricrow .lane');
  if (lane) populateLyrics(lane); else render();
}
function populateLyrics(lane) {
  lane.querySelectorAll('.label').forEach(el => el.remove());
  for (const l of lyrics()) {
    const el = lane.appendChild(document.createElement('div'));
    el.className = 'label'; el.textContent = l.text;
    el.style.cssText = `left:${l.start * PX}px;width:${(l.end - l.start) * PX}px`;
    el.title = 'Drag to move, drag the right edge to resize, double-click to edit, right-click to delete';
    el.onpointerdown = e => {
      if (e.button !== 0) return;
      const resize = e.offsetX > el.offsetWidth - 8, x = e.clientX, { start, end } = l;
      let moved = false;
      el.setPointerCapture(e.pointerId);
      el.onpointermove = m => {
        const d = (m.clientX - x) / PX; moved ||= Math.abs(m.clientX - x) > 3;
        if (!moved) return;
        if (resize) l.end = Math.max(start + 0.1, snapTime(end + d));
        else { l.start = snapTime(start + d); l.end = l.start + end - start; }
        el.style.left = l.start * PX + 'px'; el.style.width = (l.end - l.start) * PX + 'px';
      };
      el.onpointerup = () => { el.onpointermove = null; if (moved) populateLyrics(lane); };
    };
    el.ondblclick = e => { e.stopPropagation(); editLyric(l); };
    el.oncontextmenu = e => { e.preventDefault(); master.lyrics = lyrics().filter(x => x !== l); populateLyrics(lane); };
  }
}
function lyricsRow(width) {
  const el = row('Lyrics<br><small>double-click to add</small>', width, 34);
  el.classList.add('lyricrow');
  const lane = el.querySelector('.lane');
  lane.ondblclick = e => {
    if (e.target !== lane) return;
    const start = snapTime(e.offsetX / PX);
    editLyric({ text: '', start, end: start + tempo().bar });
  };
  populateLyrics(lane);
}

// effects track colors
const fxColor = b => b.color || '#7a5ea8';
function paintFx() {
  const rows = [...document.querySelectorAll('.autorow')].filter(r => r.querySelector('select[title="Connect to"]'));
  (master.buses || []).forEach((b, i) => {
    if (rows[i]) rows[i].querySelector('.head').style.boxShadow = `inset 5px 0 ${fxColor(b)}`;
    const block = rows[i]?.querySelector('.adjust');
    if (block) { block.style.borderColor = fxColor(b); block.style.background = fxColor(b) + '55'; }
  });
  document.querySelectorAll('#buses .busrow').forEach((row, i) => row.style.borderLeft = `4px solid ${fxColor(master.buses[i] || {})}`);
  const out = $('busout');
  if (out && !$('bcolor') && master.buses?.[busView]) {
    const b = master.buses[busView], label = document.createElement('label');
    label.innerHTML = 'Color <input type="color" id="bcolor">';
    out.querySelector('summary').after(label);
    $('bcolor').value = fxColor(b);
    $('bcolor').onchange = e => { b.color = e.target.value; render(); };
  }
}
const render15 = render;
render = () => {
  const view = $('stage'), top = view.scrollTop;
  render15(); lyricsRow($('ruler').style.width); paintFx(); view.scrollTop = top; moveHead();
};
const rack15 = rack; rack = () => { rack15(); paintFx(); };
const panel15 = panel; panel = () => { panel15(); paintFx(); };
render();

// ==== from round16.js ====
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

// drop a clip on another track to move it there (audio→audio, instrument/MIDI→instrument/MIDI only)
const clipMatchesTrack = (c, t) => !!c.notes === (trackKind(t) === 'midi');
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
  const leadClip = dragged.clip;
  dragged = null;
  if (to < 0 || from < 0 || to === from) return;
  if (!clipMatchesTrack(leadClip, tracks[to])) {
    return snack(leadClip.notes ? 'MIDI clips can only be moved to an Instrument track' : 'Audio clips can only be moved to an Audio track');
  }
  const list = tracks.flatMap((t, i) => t.clips.filter(c => picked.has(c)).map(c => [c, i]));
  const shift = Math.max(to - from, -Math.min(...list.map(x => x[1])));
  // Block if any selected clip would land on an incompatible existing track
  for (const [c, i] of list) {
    const dest = tracks[i + shift];
    if (dest && !clipMatchesTrack(c, dest)) {
      return snack(c.notes ? 'MIDI clips can only be moved to an Instrument track' : 'Audio clips can only be moved to an Audio track');
    }
  }
  for (const [c, i] of list) {
    while (tracks.length <= i + shift) tracks.push(newTrack(c.notes ? 'midi' : 'stereo'));
    tracks[i].clips.splice(tracks[i].clips.indexOf(c), 1);
    tracks[i + shift].clips.push(c);
  }
  cur = to;
  setTimeout(() => { render(); refresh(); });
}, true);

// piano roll preview: live real-time SoundFont note playing (like a real piano, zero rendering!)
function previewer(clip) {
  const t = tracks.find(t => t.clips.includes(clip));
  const sf = t ? instrumentOf(t) : 'osc';
  let liveEntry = null, lastNote = null, offTimer = null, sounding = null;
  if (t && sf !== 'osc') {
    getLiveSynth(t).then(e => { liveEntry = e; }).catch(e => status('Preview: ' + e.message));
  }
  return pitch => {
    ctx.resume();
    clearTimeout(offTimer);
    if (liveEntry && t && !playing) {
      const ch = t.drums ? 9 : (clip.notes?.[0]?.ch ?? 0);
      const prog = (t.program ?? -1) >= 0 ? t.program : (clip.notes?.[0]?.p ?? 0);
      if (lastNote !== null) try { liveEntry.synth.noteOff(ch, lastNote); } catch {}
      attachLiveSynth(liveEntry, ctx.destination);
      liveEntry.synth.programChange(ch, prog);
      liveEntry.synth.noteOn(ch, pitch, 100);
      lastNote = pitch;
      offTimer = setTimeout(() => {
        try { liveEntry.synth.noteOff(ch, pitch); } catch {}
        if (lastNote === pitch) lastNote = null;
      }, 450);
      return;
    }
    try { sounding?.stop(); } catch {}
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    sounding = ctx.createOscillator();
    sounding.type = t?.wave || 'triangle';
    sounding.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.4);
    sounding.connect(gain);
    sounding.start();
    sounding.stop(ctx.currentTime + 0.4);
  };
}
render();

// ==== from round17.js ====
// reopen the last project, effects rack names and raw input
let openedFile = false;
ipcRenderer.on('file', () => openedFile = true);
setInterval(() => { if (projectPath) localStorage.setItem('lastProject', projectPath); }, 500);
setTimeout(() => {
  const last = localStorage.getItem('lastProject');
  if (!openedFile && !projectPath && last && fs.existsSync(last)) run(() => openPath(last))();
}, 1200);

const busName = i => master.buses?.[i]?.name || `FX ${i + 1}`;
function decorateBuses() {
  document.querySelectorAll('#buses .busrow').forEach((row, i) => {
    const b = row.querySelector('button:not([title=Delete])');
    if (b) b.textContent = busName(i);
    row.classList.toggle('active', busView === i);
  });
  [...document.querySelectorAll('.autorow')].filter(r => r.querySelector('select[title="Connect to"]'))
    .forEach((row, i) => {
      const title = row.querySelector('.head .hline b');
      if (title) title.textContent = busName(i).toUpperCase();
      row.classList.toggle('selected', busView === i);
    });
  document.querySelectorAll('#side [data-bus]').forEach(el => {
    const text = el.closest('label').firstChild;
    if (text.nodeType === 3) text.textContent = 'To ' + busName(Number(el.dataset.bus));
  });
  const title = $('rack').querySelector('h4');
  if (title && busView >= 0) title.textContent = `Effects, ${busName(busView)}`;

  const out = $('busout'), b = master.buses?.[busView];
  if (!out || !b || $('bname')) return;
  const box = document.createElement('div');
  box.innerHTML = `<label>Name <input type="text" id="bname"></label>
    <label title="Take the track before volume and pan, all 8 channels">Raw input <input type="checkbox" class="switch" id="braw"></label>`;
  out.querySelector('summary').after(box);
  $('bname').value = b.name || '';
  $('bname').placeholder = `FX ${busView + 1}`;
  $('bname').onchange = e => { b.name = e.target.value.trim(); render(); };
  $('braw').checked = !!b.raw;
  $('braw').onchange = e => {
    b.raw = e.target.checked;
    if (b.raw) { b.mode = 'grid'; b.map ||= CH.map((n, i) => [i, i]); }
    panel(); refresh();
  };
}
const render17 = render; render = () => { render17(); decorateBuses(); };
const rack17 = rack; rack = () => { rack17(); decorateBuses(); };
const panel17 = panel; panel = () => { panel17(); decorateBuses(); };
render();

// ==== from round20.js ====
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
  if (typeof syncAutoSliders === 'function') syncAutoSliders();
  if (!playing) return;
  if (looping && range && range[1] > range[0] && !recorder) {
    if (!reversePlayback && head >= range[1] - 0.03) { head = range[0]; stop(); run(play)(); return; }
    if (reversePlayback && head <= range[0] + 0.03) { head = range[1]; stop(); run(play)(); return; }
  }
  const view = $('stage'), x = head * PX, visible = Math.max(100, view.clientWidth - 200);
  if (prefs().continuousScroll) {
    view.scrollLeft = Math.max(0, x - visible * 0.5);
  } else if (x > view.scrollLeft + visible * 0.9 || x < view.scrollLeft) {
    view.scrollLeft = Math.max(0, x - visible * 0.1);
  }
};

// highlight where a dragged file, clip or track will land
let marked = null;
const mark = (el, cls) => { marked?.classList.remove('drop-on', 'drop-line'); marked = el; el?.classList.add(cls); };
const trackAt = y => [...document.querySelectorAll('#stage .track')].find(r => { const b = r.getBoundingClientRect(); return y >= b.top && y < b.bottom; });
addEventListener('dragover', e => mark(trackAt(e.clientY) || $('stage'), e.dataTransfer.types.includes('text/track') ? 'drop-line' : 'drop-on'));
addEventListener('drop', () => mark(null), true);
addEventListener('dragend', () => mark(null));
addEventListener('dragleave', e => { if (!e.relatedTarget) mark(null); });
addEventListener('pointermove', e => {
  if (!dragged || Math.abs(e.clientY - dragged.y) < 20) return;
  const row = trackAt(e.clientY);
  const idx = row ? [...document.querySelectorAll('#stage .track')].indexOf(row) : -1;
  mark(idx >= 0 && clipMatchesTrack(dragged.clip, tracks[idx]) ? row : null, 'drop-on');
});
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
    if (!tracks[cur]) tracks[cur = 0] = newTrack('midi');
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

// ==== from round21.js ====
// piano roll edits apply immediately: live SoundFont MIDI needs zero re-rendering!
let rendering = false, again = false;
async function renderEdits() {
  if (rendering) return void (again = true);
  rendering = true;
  try {
    do {
      again = false;
      await prepareShifts();
    } while (again);
    status(); refresh();
  } catch (e) { status('Error: ' + e.message); }
  finally { rendering = false; $('busy').hidden = true; }
}

const rollSnap = (d, t) => {
  const s = tempo().beat * Number(d.querySelector('#rollsnap').value);
  return Math.max(0, s ? Math.round((t + rollShift) / s) * s - rollShift : t);
};

const baseKeyframes = keyframes;
keyframes = (d, clip, notes, cc, W) => {
  baseKeyframes(d, clip, notes, cc, W);
  const kind = d.querySelector('#evkind');

  const add = document.createElement('span');
  add.innerHTML = ' <input type="number" id="evvalue" min="0" max="127" value="64" title="Value 0 to 127"> <button id="evadd">+ Add event at playhead</button>';
  kind.parentElement.after(add);
  const sync = () => add.querySelector('#evadd').disabled = kind.value === 'v';
  kind.addEventListener('change', sync); sync();
  add.querySelector('#evadd').onclick = () => {
    const t = rollSnap(d, head - clip.start + clip.offset), c = Number(kind.value);
    const v = Math.max(0, Math.min(127, Math.round(Number(add.querySelector('#evvalue').value) || 0)));
    const old = cc.find(e => e.c === c && Math.abs(e.t - t) < 0.001);
    if (old) old.v = v; else cc.push({ t, c, v });
    kind.onchange();
  };

  const snapshotRoll = (n, e) => JSON.stringify([[...n].sort((a, b) => a.t - b.t || a.n - b.n), [...(e || [])].sort((a, b) => a.t - b.t || a.c - b.c)]);
  let last = snapshotRoll(clip.notes, clip.cc);
  const commit = () => setTimeout(() => {
    const now = snapshotRoll(notes, cc);
    if (now === last || !d.isConnected) return;
    last = now;
    const [n, e] = JSON.parse(now);
    clip.notes = n; clip.cc = e;
    clip.dur = Math.max(clip.dur, ...n.map(x => x.t + x.d - clip.offset));
    render(); renderEdits();
  });
  for (const type of ['pointerup', 'dblclick', 'contextmenu', 'click']) d.addEventListener(type, commit);
};

// ==== from round22.js ====
// shut old effects down completely: worklets keep processing until process() returns false
const KILL = `const __register = globalThis.registerProcessor;
const registerProcessor = (name, Base) => __register(name, class extends Base {
  constructor(o) { super(o); this.port.addEventListener('message', e => { if (e.data === '__kill') this.__dead = true; }); this.port.start(); }
  process(...a) { return this.__dead ? false : super.process(...a); }
});
`;
const addModuleBase = AudioWorklet.prototype.addModule;
window._addModuleRaw = addModuleBase;
AudioWorklet.prototype.addModule = async function (url, options) {
  if (String(url).includes('spessasynth_processor')) return addModuleBase.call(this, url, options);
  const code = await (await fetch(url)).text();
  const wrapped = URL.createObjectURL(new Blob([KILL + code], { type: 'text/javascript' }));
  try { return await addModuleBase.call(this, wrapped, options); } finally { URL.revokeObjectURL(wrapped); }
};
let collecting = null;
const NodeBase = AudioWorkletNode;
window.AudioWorkletNode = class extends NodeBase {
  constructor(context, name, options) {
    super(context, name, options);
    if (collecting && !/meter|loud|vu|spessasynth/i.test(name)) collecting.push(this);
  }
};
const scheduleBase = schedule;
schedule = async (ac, ...args) => {
  const mine = collecting = [];
  try { const p = await scheduleBase(ac, ...args); p.worklets = mine; return p; }
  finally { if (collecting === mine) collecting = null; }
};
const freeBase = free;
free = p => {
  freeBase(p);
  p.worklets?.forEach(n => { n.port.postMessage('__kill'); n.disconnect(); });
};

// M S A as icons, grouped without gaps
Object.assign(ICONS, { mute: 'mute', solo: 'solo', automation: 'automation' });
function iconButtons() {
  document.querySelectorAll('#stage .track .head').forEach(head => {
    let group = head.querySelector('.msa');
    const buttons = group ? [...group.querySelectorAll('button')] : [...head.querySelectorAll('button:not(.deltrack)')];
    if (!group) {
      group = document.createElement('div');
      group.className = 'msa';
    }
    while (buttons.length < 3) {
      const button = document.createElement('button');
      button.type = 'button';
      buttons.push(button);
      group.appendChild(button);
    }
    buttons.forEach((b, i) => {
      const [key, letter, title] = [['mute', 'M', 'Mute'], ['solo', 'S', 'Solo'], ['automation', 'A', 'Automation']][i] || [];
      if (!key) return;
      b.title ||= title; b.innerHTML = icon(key) + `<span>${letter}</span>`;
      if (b.parentElement !== group) group.appendChild(b);
    });
    if (!group.parentElement) head.appendChild(group);
  });
}

// drag effects tracks to reorder them
function draggableBuses() {
  const rows = [...document.querySelectorAll('.autorow')].filter(r => r.querySelector('select[title="Connect to"]'));
  rows.forEach((el, i) => {
    el.classList.add('fxrow');
    const head = el.querySelector('.head');
    head.draggable = true;
    head.ondragstart = e => e.dataTransfer.setData('text/bus', i);
    el.ondrop = e => {
      const from = e.dataTransfer.getData('text/bus');
      if (from === '') return;
      e.preventDefault(); e.stopPropagation(); mark(null);
      const order = master.buses.map((b, n) => n);
      order.splice(i, 0, ...order.splice(Number(from), 1));
      tracks.forEach(t => { if (t.sends) t.sends = order.map(n => t.sends[n] || 0); });
      master.buses = order.map(n => master.buses[n]);
      busView = -1; render(); refresh();
    };
  });
}
addEventListener('dragover', e => {
  if (e.dataTransfer.types.includes('text/bus')) mark(e.target.closest?.('.fxrow'), 'drop-line');
});
const render22 = render; render = () => { render22(); iconButtons(); draggableBuses(); };
render();

// ==== from round23.js ====
// loop icon, piano roll scrub ruler and tempo grid
$('loop').innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z"/></svg>';
let rollShift = 0; // project time where the clip's note time 0 sits

const keyframes23 = keyframes;
keyframes = (d, clip, notes, cc, W) => {
  keyframes23(d, clip, notes, cc, W);
  const view = d.querySelector('#rollview'), grid = d.querySelector('#rollgrid');
  const ruler = document.createElement('div');
  ruler.id = 'rollruler';
  ruler.innerHTML = '<div></div>';
  view.before(ruler);
  const strip = ruler.firstChild, width = parseFloat(grid.style.width);
  strip.style.width = width + 'px';
  view.addEventListener('scroll', () => ruler.scrollLeft = view.scrollLeft);
  const line = grid.appendChild(document.createElement('div'));
  line.className = 'rollhead';

  let drawn = '', knob;
  const drawGrid = () => {
    rollShift = clip.start - clip.offset;
    const { beat, bar } = tempo(), first = (((-rollShift) % bar) + bar) % bar;
    const px = v => v * W + 'px';
    grid.style.backgroundImage = 'linear-gradient(90deg, var(--text) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px), linear-gradient(var(--line) 1px, transparent 1px)';
    grid.style.backgroundSize = `${px(bar)} 12px, ${px(beat)} 12px, ${px(beat)} 12px`;
    grid.style.backgroundPosition = `${px(first)} 0, ${px(first % beat)} 0, 0 0`;
    strip.innerHTML = '';
    for (let t = first % beat; t * W < width; t += beat) {
      const mark = strip.appendChild(document.createElement('span'));
      mark.style.left = t * W + 'px';
      mark.textContent = barLabel(t + rollShift + 0.0001);
    }
    knob = strip.appendChild(document.createElement('i'));
  };

  const seek = e => {
    head = Math.max(0, (e.clientX - strip.getBoundingClientRect().left) / W + rollShift);
    moveHead();
  };
  ruler.onpointerdown = e => {
    const was = !!playing; stop();
    ruler.setPointerCapture(e.pointerId); seek(e);
    ruler.onpointermove = seek;
    ruler.onpointerup = () => { ruler.onpointermove = null; if (was) run(play)(); };
  };

  (function follow() {
    if (!d.isConnected) return;
    const key = [master.bpm, master.sig, clip.start, clip.offset].join();
    if (key !== drawn) { drawn = key; drawGrid(); }
    const x = (head - rollShift) * W;
    line.style.left = x + 'px';
    knob.style.left = x + 'px';
    if (playing && x > view.scrollLeft + view.clientWidth - 80) view.scrollLeft = x - 60;
    requestAnimationFrame(follow);
  })();
};

// ---- transport, trim keys, track duplicate, title, DC offset ----
FX.RemoveDCOffset = ['', 'RemoveDCOffset', []];
classes.RemoveDCOffset = class {
  constructor(ac, input, output) { const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 10; f.Q.value = 0.707; input.connect(f).connect(output); }
};
// effects tracks are send only
const renderSendsOnly = render;
render = () => { master.buses?.forEach(b => b.link = 'send'); renderSendsOnly(); };

function seekTo(time) { const was = !!playing; stop(); head = Math.max(0, time); moveHead(); if (was) run(play)(); }
const chapters = () => [...new Set([0, ...labels().map(l => l.start), end()])].sort((a, b) => a - b);
const goPrev = () => seekTo(chapters().filter(t => t < head - 0.3).pop() ?? 0);
const goNext = () => seekTo(chapters().find(t => t > head + 0.05) ?? end());

let metro = false, nextBeat = 0;
function click(time, accent) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1600 : 1000;
  g.gain.setValueAtTime(0.3, time); g.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
  o.connect(g).connect(ctx.destination); o.start(time); o.stop(time + 0.06);
}
let lastHead = 0;
setInterval(() => {
  if (!metro || !playing) return void (nextBeat = -1);
  const { beat, num } = tempo();
  if (nextBeat < 0 || head < lastHead) nextBeat = Math.ceil(head / beat - 0.02);
  lastHead = head;
  while (nextBeat * beat < head + 0.12) {
    if (nextBeat * beat >= head - 0.03) click(ctx.currentTime + Math.max(0, nextBeat * beat - head), nextBeat % num === 0);
    nextBeat++;
  }
}, 25);

for (const [id, label, title, action, place] of [
  ['prev', '<img src="icons/monosource/first_page.svg" class="tint" alt="Previous">', 'Start / previous label', goPrev, 'record'],
  ['next', '<img src="icons/monosource/last_page.svg" class="tint" alt="Next">', 'End / next label', goNext, 'loop'],
  ['metro', '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3h8l3 18H5zM12 15L18 6"/></svg>', 'Metronome', () => { metro = !metro; $('metro').classList.toggle('on', metro); }, 'next']]) {
  const b = document.createElement('button');
  b.id = id; b.innerHTML = label; b.title = title; b.onclick = action;
  id === 'prev' ? $(place).before(b) : $(place).after(b);
}

// Alt+[ / Alt+] trim the selected clips to the playhead, [ / ] move them there
function edge(side, trimIt) {
  for (const c of chosen()) {
    const offsetEnd = c.start + c.dur;
    if (!trimIt) c.start = Math.max(0, side === 'start' ? head : head - c.dur);
    else if (side === 'start' && head < offsetEnd && c.offset + head - c.start >= 0) { c.offset += head - c.start; c.dur = offsetEnd - head; c.start = head; }
    else if (side === 'end' && head > c.start) c.dur = Math.min(head - c.start, c.notes ? Infinity : bufferOf(c).duration - c.offset);
  }
  render(); refresh();
}
function duplicateTrack() {
  if (!tracks[cur]) return;
  const copy = JSON.parse(JSON.stringify(tracks[cur]));
  copy.name = (copy.name || `Track ${cur + 1}`) + ' copy';
  tracks.splice(cur + 1, 0, copy); cur++; render(); refresh();
}
function addMidiClip() {
  const c = { notes: [], name: 'MIDI', start: snapTime(head), offset: 0, dur: tempo().bar * 2 };
  if (!tracks[cur]) tracks[cur = 0] = newTrack('midi');
    tracks[cur].clips.push(c); render(); pianoRoll(c);
}
Object.assign(extraCommands, { 'add-midi': addMidiClip, 'dup-track': duplicateTrack,
  'trim-start': () => edge('start', true), 'trim-end': () => edge('end', true), 'move-start': () => edge('start'), 'move-end': () => edge('end') });
Object.assign(KEYS, { 'mod+shift+KeyJ': 'dup-track', BracketLeft: 'move-start', BracketRight: 'move-end' });
addEventListener('keydown', e => {
  if (!e.altKey || !/^Bracket/.test(e.code) || e.target.matches('input, textarea')) return;
  e.preventDefault(); e.stopImmediatePropagation();
  run(extraCommands[e.code === 'BracketLeft' ? 'trim-start' : 'trim-end'])();
}, true);

// right click opens the menu without scrubbing
$('stage').addEventListener('pointerdown', e => { if (e.button === 2 && !e.target.closest('.clip, .autorow')) e.stopPropagation(); }, true);

// clicking outside the tracks shows the Master effects; a new or opened project refreshes the Effects tab
$('stage').addEventListener('pointerdown', e => {
  if (e.button === 0 && e.target === $('stage')) setTimeout(() => { masterView = true; busView = -1; rack(); });
});
let shownTracks = tracks;
setInterval(() => {
  if (tracks !== shownTracks) { shownTracks = tracks; busView = -1; masterView = false; unselected = false; rack(); panel(); }
  const name = projectPath ? path.basename(projectPath, '.truesrs') : 'Untitled';
  const channels = ctx.destination.channelCount >= 8 ? (prefs().surround || '7.1') : 'Stereo';
  document.title = `Digital TrueSurround Studio - ${name}${isDirty() ? ' •' : ''} - ${channels}`;
}, 400);
render();

// ==== export: progress, cancel, metadata, lyrics, 5.1 ====
const TAGS = [['title', 'Title'], ['artist', 'Artist'], ['album', 'Album'], ['track', 'Track (e.g. 1/12)'], ['date', 'Year'], ['comment', 'Comment'], ['album_artist', 'Album artist'], ['composer', 'Composer']];
function metadataEditor() {
  const meta = master.meta ||= {};
  let cover = meta.cover || '';
  const d = document.body.appendChild(document.createElement('dialog'));
  d.innerHTML = `<form method="dialog"><h4>Metadata</h4>${TAGS.map(([k, n]) => `<label>${n} <input type="text" name="${k}"></label>`).join('')}
    <img id="mcover" style="width:120px;height:120px;object-fit:cover"><br><button type="button" id="mpick">Album cover…</button> <button type="button" id="mclear">Remove cover</button><br><br>
    <button value="ok">OK</button> <button value="">Cancel</button></form>`;
  for (const [k] of TAGS) d.querySelector(`[name=${k}]`).value = meta[k] || '';
  const show = () => { const img = d.querySelector('#mcover'); img.hidden = !cover; if (cover) img.src = cover; };
  d.querySelector('#mpick').onclick = run(async () => {
    const r = await pick('Image', ['jpg', 'jpeg', 'png']);
    if (r.canceled) return;
    const file = r.filePaths[0];
    cover = `data:image/${/png$/i.test(file) ? 'png' : 'jpeg'};base64,` + (await fs.promises.readFile(file)).toString('base64'); show();
  });
  d.querySelector('#mclear').onclick = () => { cover = ''; show(); };
  d.onclose = () => {
    if (d.returnValue === 'ok') { for (const [k] of TAGS) meta[k] = d.querySelector(`[name=${k}]`).value.trim(); meta.cover = cover; }
    d.remove();
  };
  show(); d.showModal();
}
extraCommands.metadata = metadataEditor;

async function importLrc() {
  const r = await pick('Lyrics', ['lrc', 'txt']);
  if (r.canceled) return;
  const lines = [...(await fs.promises.readFile(r.filePaths[0], 'utf8')).matchAll(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/gm)]
    .map(m => ({ start: m[1] * 60 + Number(m[2]), text: m[3].trim() }));
  if (!lines.length) return snack('No timed [mm:ss] lines found');
  master.lyrics = lines.map((l, i) => ({ ...l, end: lines[i + 1]?.start ?? l.start + 3 })).filter(l => l.text);
  render(); snack(`Imported ${master.lyrics.length} lyric lines`);
}

async function exportOptions() {
  const done = askExport();
  const d = [...document.querySelectorAll('dialog[open]')].pop(), layout = d.querySelector('#x_layout');
  layout.add(new Option('5.1 (SL/SR mixed into BL/BR)', '51'), 2);
  if (prefs().surround === '5.1') layout.value = '51';
  const extra = document.createElement('div');
  extra.innerHTML = `<label>Lyrics <select id="x_lyrics"><option value="both">Embed and .lrc file</option><option value="embed">Embed only</option><option value="file">.lrc file only</option><option value="none">None</option></select></label>
    <button type="button" id="x_import">Import lyrics…</button>
    <label>Include metadata <input type="checkbox" class="switch" id="x_meta" checked></label><button type="button" id="x_edit">Edit metadata…</button>`;
  d.querySelector('#x_note').before(extra);
  extra.querySelector('#x_import').onclick = run(importLrc);
  extra.querySelector('#x_edit').onclick = metadataEditor;
  const o = await done;
  return o && { ...o, lyrics: extra.querySelector('#x_lyrics').value, meta: extra.querySelector('#x_meta').checked };
}

const mapBase = mapChannels;
mapChannels = (buf, o) => {
  if (o.layout !== '51') return mapBase(buf, o);
  const src = EXPORT_CH.map((n, i) => o['ch' + i] ? buf.getChannelData(i) : null), out = new Float32Array(buf.length * 6);
  for (let c = 0; c < 6; c++) for (const [from, gain] of [[c, 1], ...(c === 4 ? [[6, 0.707]] : c === 5 ? [[7, 0.707]] : [])]) {
    const d = src[from];
    if (d) for (let i = 0; i < buf.length; i++) out[i * 6 + c] += d[i] * gain;
  }
  return { out, channels: 6 };
};

const encoderTag = () => new Promise(ok => execFile(ffmpeg, ['-version'], (err, so = '') => {
  const version = /ffmpeg version (\S+)/.exec(so)?.[1] || '?', lavf = /libavformat\s+([\d. ]+?)\//.exec(so)?.[1].replace(/ /g, '') || '?';
  let app = '';
  try { app = require(path.join(__dirname, 'package.json')).version || ''; } catch {}
  ok(`Digital TrueSurround Studio ${app} - FFmpeg ${version} with Lavf${lavf}`);
}));

exportMix = async function () {
  if (!end()) throw new Error('Import something first.');
  const o = await exportOptions();
  if (!o) return;
  const ticked = EXPORT_CH.filter((n, i) => o['ch' + i]).length;
  if (!ticked) throw new Error('Tick at least one channel.');
  if (o.format === 'mp3' && (o.layout === 'all' || o.layout === '51' || (o.layout === 'picked' && ticked > 2))) throw new Error('MP3 holds 1 or 2 channels. Pick a downmix or another format.');
  const ext = o.format === 'wav' && o.endian === 'be' ? 'aiff' : o.format;
  const r = await ipcRenderer.invoke('save', { defaultPath: (master.meta?.title || 'mix') + '.' + ext, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  if (r.canceled) return;

  stop();
  const d = document.body.appendChild(document.createElement('dialog'));
  d.innerHTML = '<h4 id="xp_text">Rendering… 0%</h4><progress class="progress" id="xp_bar" max="100" value="0" style="width:280px"></progress><br><br><button id="xp_cancel">Cancel</button>';
  d.oncancel = e => e.preventDefault();
  let child = null, cancelled = false, abort;
  const aborted = new Promise((ok, no) => abort = no);
  aborted.catch(() => {});
  d.querySelector('#xp_cancel').onclick = () => { cancelled = true; child?.kill(); abort(new Error('cancelled')); };
  const progress = (text, p) => { d.querySelector('#xp_text').textContent = `${text} ${p}%`; d.querySelector('#xp_bar').value = p; exportState(`${text} ${p}%`); };
  const unless = promise => Promise.race([promise, aborted]);
  d.showModal(); ipcRenderer.send('exporting', true);
  let dir;
  try {
    const tail = Math.max(0, ...tracks.map(t => t.release)) + 4, seconds = end() + tail;
    const off = new OfflineAudioContext(8, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate);
    off.destination.channelInterpretation = 'discrete';
    await unless(schedule(off, 0, false, false));
    for (let p = 5; p < 100; p += 5) off.suspend(seconds * p / 100).then(() => { if (!cancelled) { progress('Rendering…', Math.round(p * 0.7)); off.resume(); } });
    const { out, channels } = mapChannels(await unless(off.startRendering()), o);

    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mt-'));
    const raw = path.join(dir, 'mix.f32');
    await fs.promises.writeFile(raw, Buffer.from(out.buffer));
    const meta = o.meta ? master.meta || {} : {}, lines = lrcText();
    const tags = TAGS.filter(([k]) => meta[k]).flatMap(([k]) => ['-metadata', `${k}=${meta[k]}`]);
    if (lines && (o.lyrics === 'both' || o.lyrics === 'embed')) tags.push('-metadata', `${o.format === 'mp3' ? 'lyrics-eng' : 'lyrics'}=${lines}`);
    const tool = await encoderTag(); // FFmpeg overwrites "encoder" itself, so these fields carry ours
    tags.push('-metadata', `encoded_by=${tool}`, '-metadata', `encoding_tool=${tool}`, '-fflags', '+bitexact');
    const inputs = ['-y', '-f', 'f32le', '-ar', String(ctx.sampleRate), '-ac', String(channels), '-i', raw];
    let art = [];
    if (meta.cover && ['mp3', 'flac', 'm4a'].includes(o.format)) {
      const image = path.join(dir, meta.cover.startsWith('data:image/png') ? 'cover.png' : 'cover.jpg');
      await fs.promises.writeFile(image, Buffer.from(meta.cover.split(',')[1], 'base64'));
      inputs.push('-i', image);
      art = ['-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-disposition:v', 'attached_pic', ...(o.format === 'mp3' ? ['-id3v2_version', '3'] : [])];
    }
    if (cancelled) throw new Error('cancelled');
    await unless(new Promise((ok, no) => {
      child = execFile(ffmpeg, [...inputs, ...art, ...ffmpegArgs(o, channels), ...tags, r.filePath], { maxBuffer: 64 * 1024 * 1024 }, (err, so, se) => err ? no(new Error(se.trim().split('\n').pop())) : ok());
      child.stderr.on('data', chunk => {
        const m = /time=(\d+):(\d+):([\d.]+)/.exec(String(chunk));
        if (m && !cancelled) progress('Encoding…', 70 + Math.min(30, Math.round((m[1] * 3600 + m[2] * 60 + +m[3]) / seconds * 30)));
      });
    }));
    if (lines && (o.lyrics === 'both' || o.lyrics === 'file')) await fs.promises.writeFile(r.filePath.replace(/\.[^.\\/]+$/, '') + '.lrc', lines);
    snack('Export done'); exportState('Export done');
  } catch (e) {
    if (!cancelled) { exportState('Export failed'); throw e; }
    if (child) await fs.promises.rm(r.filePath, { force: true });
    exportState('Export cancelled');
  } finally {
    d.close(); d.remove(); ipcRenderer.send('exporting', false); status();
    if (dir) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    setTimeout(exportState, 4000);
  }
};

// ==== track headers and drag-to-select, after the reference images ====
const svgLine = d => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8">${d}</svg>`;
const HEAD_ICONS = { audio: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>', midi: '<path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/>',
  label: '<path d="M6 21V4l12 5-12 5"/>', lyric: '<path d="M4 6h16M4 12h16M4 18h9"/>', fx: '<path d="M5 4v16M12 4v16M19 4v16M2 9h6M9 15h6M16 8h6"/>' };
function make(tag, cls, html = '') { const el = document.createElement(tag); el.className = cls; el.innerHTML = html; return el; }

function popMenu(x, y, items) {
  $('ctxmenu')?.remove();
  const menu = document.body.appendChild(make('div', ''));
  menu.id = 'ctxmenu';
  for (const [label, action] of items) {
    const b = menu.appendChild(make('button', ''));
    b.textContent = label; b.onclick = () => { menu.remove(); action(); };
  }
  menu.style.left = Math.min(x, innerWidth - 170) + 'px';
  menu.style.top = Math.min(y, innerHeight - menu.offsetHeight - 8) + 'px';
}
function titleLine(kind, text, items) {
  const line = make('div', 'hline', svgLine(HEAD_ICONS[kind]) + '<b></b><button class="more" title="More">⋯</button>');
  line.querySelector('b').textContent = text;
  line.querySelector('.more').onclick = e => { e.stopPropagation(); popMenu(e.clientX, e.clientY, items); };
  return line;
}
const openEffects = () => { document.querySelector('.tabs [data-tab=effects]')?.click(); rack(); };

function panKnob(t) {
  const knob = make('div', 'pan-knob', '<i></i>');
  knob._owner = t;
  const paint = () => { knob.firstChild.style.transform = `rotate(${(t.pan || 0) * 135}deg)`; knob.title = `Pan ${Math.round((t.pan || 0) * 100)} (drag, double-click to centre)`; };
  knob._paint = paint;
  knob.onpointerdown = e => {
    const y = e.clientY, from = t.pan || 0;
    knob.setPointerCapture(e.pointerId);
    knob.onpointermove = m => {
      t.pan = Math.max(-1, Math.min(1, from + (y - m.clientY) / 60));
      if (typeof upsertAutoPoint === 'function') upsertAutoPoint(t, 'pan', t.pan);
      paint(); remix();
    };
    knob.onpointerup = () => { knob.onpointermove = null; if (propsOpen) panel(); if (points(t, 'pan').length) refresh(); };
  };
  knob.ondblclick = () => {
    t.pan = 0;
    if (typeof upsertAutoPoint === 'function') upsertAutoPoint(t, 'pan', 0);
    paint(); remix(); if (propsOpen) panel(); if (points(t, 'pan').length) refresh();
  };
  paint();
  return knob;
}

function trackHeads() {
  document.querySelectorAll('#stage .track').forEach((rowEl, i) => {
    const t = tracks[i], head = rowEl.querySelector('.head');
    if (head.querySelector('.track-title') && head.querySelector('.track-controls')) return;
    const kind = trackKind(t), meta = KIND_META[kind];
    const title = titleLine(kind === 'midi' ? 'midi' : 'audio', t.name || `Track ${i + 1}`, [
      ['Properties', () => { cur = i; busView = -1; masterView = false; unselected = false; setPropsOpen(true); render(); }],
      ['Effects', () => { cur = i; busView = -1; masterView = false; unselected = false; render(); openEffects(); }],
      ['Rename', async () => { const r = await form('Rename track', [['name', 'Name', 'text', t.name || '']]); if (r) { t.name = r.name.trim(); render(); } }],
      ['Duplicate track', () => { cur = i; duplicateTrack(); }],
      ['Delete track', () => head.querySelector('.deltrack').click()],
      ['Add automation lane', () => addAutomationLane(t)]]);
    // replace generic icon with the track kind icon (mono / stereo / multichannel / midi)
    const oldSvg = title.querySelector('svg');
    if (oldSvg) {
      const img = make('img', 'tint kind-icon');
      img.src = `icons/monosource/${meta.icon}.svg`;
      img.title = `${meta.label} Track`;
      img.alt = meta.label;
      img.onerror = () => img.replaceWith(oldSvg);
      oldSvg.replaceWith(img);
    }
    title.classList.add('track-title');
    const controls = make('div', 'hline track-controls'), volume = make('input', 'vol');
    Object.assign(volume, { type: 'range', min: 0, max: 1.5, step: 0.01, value: t.volume });
    const db = () => volume.title = 'Volume ' + (volume.value > 0 ? (20 * Math.log10(volume.value)).toFixed(1) : '-60.0') + ' dB';
    volume.oninput = () => {
      t.volume = Number(volume.value); db();
      if (typeof upsertAutoPoint === 'function') upsertAutoPoint(t, 'volume', t.volume);
      if (cur === i && propsOpen) { const s = $('side').querySelector('[data-k="volume"]'); if (s) { s.value = t.volume; syncSliderDb?.(s); } }
      remix();
    };
    volume.onchange = () => { if (points(t, 'volume').length) refresh(); };
    db();
    const knob = panKnob(t);
    controls.append(knob, volume, head.querySelector('.msa'));
    controls.onclick = e => { if (!e.target.closest('button')) e.stopPropagation(); };
    // sliders and knobs must not start a track drag
    controls.onpointerdown = () => { head.draggable = false; addEventListener('pointerup', () => head.draggable = true, { once: true }); };
    head.querySelector('b').remove(); head.querySelector('br')?.remove();
    head.prepend(title, controls);
  });
}

function sideHeads() {
  document.querySelectorAll('#stage .autorow').forEach(rowEl => {
    const head = rowEl.querySelector('.head'), isFx = head.querySelector('select[title="Connect to"]');
    const isMaster = rowEl.classList.contains('masterrow');
    const kind = isFx ? 'fx' : isMaster ? 'master' : /^Labels/.test(head.textContent) ? 'label' : /^Lyrics/.test(head.textContent) ? 'lyric' : null;
    if (!kind || head.querySelector('.hline')) return;
    const i = [...document.querySelectorAll('#stage .autorow select[title="Connect to"]')].indexOf(isFx);
    const bar = () => tempo().bar;
    const spec = kind === 'label' ? ['LABELS', 'Add label', () => {
        const start = snapTime(head_());
        labels().push({ id: 'l' + Date.now(), name: 'Label ' + (labels().length + 1), start, end: start + bar() });
        const lane = rowEl.querySelector('.lane');
        if (lane) populateLabels(lane);
      }, [['Delete all labels', () => { master.labels = []; const lane = rowEl.querySelector('.lane'); if (lane) populateLabels(lane); }]]]
      : kind === 'lyric' ? ['LYRICS', 'Add lyric', () => editLyric({ text: '', start: snapTime(head_()), end: snapTime(head_()) + bar() }), [['Import .lrc…', () => run(importLrc)()], ['Delete all lyrics', () => { master.lyrics = []; const lane = rowEl.querySelector('.lane'); if (lane) populateLyrics(lane); }]]]
      : kind === 'master' ? ['MASTER', 'Effects', () => { masterView = true; busView = -1; openEffects(); }, [
        ['Master Effects', () => { masterView = true; busView = -1; openEffects(); }],
        ['Clear volume automation', () => { if (master.auto) master.auto.volume = []; rowEl._paint?.(); refresh(); }]
      ]]
      : [busName(i).toUpperCase(), 'Effects', () => { busView = i; masterView = false; unselected = false; setPropsOpen(true); render(); openEffects(); }, [
        ['Properties', () => { busView = i; masterView = false; unselected = false; setPropsOpen(true); render(); }],
        ['Delete effects track', () => document.querySelectorAll('#buses .busrow button[title=Delete]')[i]?.click()]
      ]];
    const button = make('button', 'wide'); button.textContent = spec[1]; button.onclick = e => { e.stopPropagation(); spec[2](); };
    head.innerHTML = isFx ? '<select title="Connect to" hidden></select><button hidden></button>' : '';
    head.prepend(titleLine(kind === 'master' ? 'fx' : kind, spec[0], spec[3]), button);
    if (isFx) {
      head.onclick = e => {
        if (e.target.closest('button, input, .sizer')) return;
        busView = i; masterView = false; unselected = false;
        setPropsOpen(true); rack(); panel(); decorateBuses();
      };
    }
    rowEl.style.height = (isFx ? (master.buses[i]?.height || rowPresetHeight('fx')) : isMaster ? (master.height || rowPresetHeight('master')) : 68) + 'px';
  });
}
const head_ = () => head; // the playhead, where new items go

const renderHeads = render;
render = () => { renderHeads(); trackHeads(); sideHeads(); };

// drag on empty space to draw a selection box, like on the desktop
$('stage').addEventListener('pointerdown', e => {
  if (e.button !== 0 || !(e.target === $('stage') || e.target.matches('.track .lane'))) return;
  const x = e.clientX, y = e.clientY, keep = e.ctrlKey || e.shiftKey ? [...picked] : [];
  let box = null;
  const move = m => {
    if (!box && Math.hypot(m.clientX - x, m.clientY - y) < 6) return;
    box ||= document.body.appendChild(make('div', 'marquee'));
    const area = { left: Math.min(x, m.clientX), top: Math.min(y, m.clientY), right: Math.max(x, m.clientX), bottom: Math.max(y, m.clientY) };
    Object.assign(box.style, { left: area.left + 'px', top: area.top + 'px', width: area.right - area.left + 'px', height: area.bottom - area.top + 'px' });
    picked.clear(); keep.forEach(c => picked.add(c));
    document.querySelectorAll('#stage .clip').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.right > area.left && r.left < area.right && r.bottom > area.top && r.top < area.bottom) picked.add(el.clip);
    });
    sel = [...picked][0] || null; paintSelection();
  };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); box?.remove(); };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}, true);
render();

// ==== resizable rows, clip fades, spectrogram view ====
// fades: clip.fadeIn / fadeOut in seconds, clip.curveIn / curveOut from -1 to 1
const fadeShape = (x, curve) => Math.max(0, Math.min(1, x)) ** (4 ** (curve || 0));
const fadeAt = (c, t) => (c.fadeIn ? fadeShape(t / c.fadeIn, c.curveIn) : 1) * (c.fadeOut ? fadeShape((c.dur - t) / c.fadeOut, c.curveOut) : 1);
function fadeGain(ac, c, target, at, skip, reverse = false) {
  if (!c.fadeIn && !c.fadeOut) return target;
  const g = ac.createGain(), length = c.dur - skip;
  g.gain.setValueCurveAtTime(Float32Array.from({ length: 1024 }, (_, i) => fadeAt(c, reverse ? length * (1 - i / 1023) : skip + length * i / 1023)), at, length);
  g.connect(target);
  return g;
}
function fadeOverlay(el) {
  const c = el.clip;
  if (c.notes && instrumentOf(tracks.find(t => t.clips.includes(c))) === 'osc') return;
  const box = el.appendChild(make('div', 'fades', '<svg viewBox="0 0 1000 100" preserveAspectRatio="none"><path/></svg>'));
  const handles = ['in', 'out', 'curveIn', 'curveOut'].map(k => { const h = box.appendChild(make('i', k.startsWith('curve') ? 'bend' : 'fade')); h.dataset.k = k; return h; });
  const paint = () => {
    const x = t => t / c.dur * 1000;
    const line = (from, to) => Array.from({ length: 25 }, (_, i) => { const t = from + (to - from) * i / 24; return `${x(t)},${100 - fadeAt(c, t) * 100}`; }).join(' L');
    box.querySelector('path').setAttribute('d', (c.fadeIn ? `M${line(0, c.fadeIn)}` : '') + (c.fadeOut ? ` M${line(c.dur - c.fadeOut, c.dur)}` : ''));
    for (const h of handles) {
      const k = h.dataset.k, isIn = k === 'in' || k === 'curveIn', len = (isIn ? c.fadeIn : c.fadeOut) || 0, bend = k.startsWith('curve');
      const t = bend ? (isIn ? len / 2 : c.dur - len / 2) : (isIn ? len : c.dur - len);
      h.hidden = bend && !len;
      h.style.left = t / c.dur * 100 + '%';
      h.style.top = bend ? (1 - fadeAt(c, t)) * 100 + '%' : '0';
    }
  };
  for (const h of handles) h.onpointerdown = e => {
    e.stopPropagation(); h.setPointerCapture(e.pointerId);
    const k = h.dataset.k, x = e.clientX, y = e.clientY, key = { in: 'fadeIn', out: 'fadeOut' }[k] || k, from = c[key] || 0;
    h.onpointermove = m => {
      if (k === 'in') c.fadeIn = Math.max(0, Math.min(c.dur - (c.fadeOut || 0), from + (m.clientX - x) / PX));
      else if (k === 'out') c.fadeOut = Math.max(0, Math.min(c.dur - (c.fadeIn || 0), from - (m.clientX - x) / PX));
      else c[k] = Math.max(-1, Math.min(1, from + (m.clientY - y) / 60));
      paint();
    };
    h.onpointerup = ev => { ev.stopPropagation(); h.onpointermove = null; refresh(); };
  };
  paint();
}

// spectrogram: 512 point FFT with preallocated buffers (called directly by renderer draw() with overscan)
const _SPEC_N = 512, _SPEC_ROWS = 48;
const _specRe = new Float32Array(_SPEC_N), _specIm = new Float32Array(_SPEC_N);
const _specWin = Float32Array.from({ length: _SPEC_N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / _SPEC_N));
const _specIdx = Int16Array.from({ length: _SPEC_ROWS }, (_, r) => Math.floor((r / _SPEC_ROWS) ** 2 * 255));
const _specPal = Array.from({ length: 64 }, (_, i) => {
  const l = i / 63;
  return `hsl(${260 - 260 * l} 90% ${l * 60}%)`;
});
function spectrumFast(data, start) {
  const N = _SPEC_N, re = _specRe, im = _specIm;
  for (let i = 0; i < N; i++) { re[i] = (data[start + i] || 0) * _specWin[i]; im[i] = 0; }
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j |= bit;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; }
  }
  for (let size = 2; size <= N; size *= 2) {
    const half = size >> 1, ang = -2 * Math.PI / size;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < N; i += size) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}
function drawSpectrogram(cv, c, buf, drawLeft, dpr) {
  const data = buf.getChannelData(0), g = cv.getContext('2d'), k = PX * dpr;
  const t0 = c.offset + drawLeft / PX, H = cv.height, rowH = H / _SPEC_ROWS + 1, sr = buf.sampleRate;
  const stepX = Math.max(3, Math.round(3 * dpr));
  g.clearRect(0, 0, cv.width, H);
  for (let x = 0; x < cv.width; x += stepX) {
    spectrumFast(data, Math.floor((t0 + x / k) * sr));
    for (let r = 0; r < _SPEC_ROWS; r++) {
      const bin = _specIdx[r];
      const mag = Math.hypot(_specRe[bin], _specIm[bin]);
      const level = Math.max(0, Math.min(1, 1 + Math.log10(mag / 128 + 1e-9) / 4));
      g.fillStyle = _specPal[(level * 63) | 0];
      g.fillRect(x, H * (1 - (r + 1) / _SPEC_ROWS), stepX, rowH);
    }
  }
}

// drag the bottom edge of a header to snap-resize its row (Small / Default / Big)
function resizable(rowEl, owner, key, group = 'track') {
  const apply = h => {
    rowEl.style.height = h + 'px';
    rowEl.classList.toggle('compact', h <= 46);
    rowEl.querySelectorAll('.clip').forEach(el => el.style.height = Math.max(24, h - 6) + 'px');
    if (rowEl._paint) rowEl._paint();
  };
  const initial = owner[key] ? snapRowHeight(owner[key], group)[1] : rowPresetHeight(group);
  apply(initial);
  const grip = rowEl.querySelector('.head').appendChild(make('div', 'sizer'));
  grip.title = 'Drag to resize (snaps to Small, Default, Big)';
  grip.onclick = e => e.stopPropagation();
  grip.onpointerdown = e => {
    e.stopPropagation(); e.preventDefault(); grip.setPointerCapture(e.pointerId);
    const head = rowEl.querySelector('.head'), y = e.clientY, from = rowEl.offsetHeight;
    const badge = document.body.appendChild(make('div', 'sizer-badge'));
    head.draggable = false;
    const show = (name, cx, cy) => {
      badge.textContent = name;
      badge.style.left = (cx + 12) + 'px';
      badge.style.top = (cy - 12) + 'px';
    };
    show(snapRowHeight(from, group)[0], e.clientX, e.clientY);
    grip.onpointermove = m => {
      const [label, h] = snapRowHeight(from + m.clientY - y, group);
      owner[key] = h;
      apply(h);
      show(label, m.clientX, m.clientY);
    };
    grip.onpointerup = () => {
      grip.onpointermove = null;
      badge.remove();
      head.draggable = true;
      redraw();
    };
  };
}
function rowExtras() {
  document.querySelectorAll('#stage .track').forEach((rowEl, i) => {
    const t = tracks[i];
    if (rowEl.querySelector('.sizer')) return;
    const b = make('button', 'spec' + (t.spectral ? ' on' : ''), svgLine('<path d="M3 12v2M7 8v10M11 4v18M15 9v8M19 11v4"/>'));
    b.title = t.spectral ? 'Show waveform' : 'Show spectrogram';
    b.onclick = e => { e.stopPropagation(); t.spectral = !t.spectral; render(); };
    rowEl.querySelector('.hline').insertBefore(b, rowEl.querySelector('.more'));
    rowEl.querySelectorAll('.clip').forEach(fadeOverlay);
    resizable(rowEl, t, 'height', 'track');
  });
  let fxIndex = 0;
  document.querySelectorAll('#stage .autorow').forEach(rowEl => {
    if (rowEl.querySelector('.sizer')) return;
    if (rowEl.querySelector('select[title="Connect to"]')) {
      const i = fxIndex++;
      const del = rowEl.querySelector('.hline').appendChild(make('button', 'deltrack', '×'));
      del.onclick = e => { e.stopPropagation(); document.querySelectorAll('#buses .busrow button[title=Delete]')[i]?.click(); };
      resizable(rowEl, master.buses[i], 'height', 'fx');
    } else if (rowEl.classList.contains('masterrow')) {
      resizable(rowEl, master, 'height', 'master');
    }
  });
}
const renderRows = render;
render = () => { renderRows(); rowExtras(); };
render();

// ==== all automation lanes, effects track M S A, surround X/Y, centre and height ====
const LANES = { volume: ['Volume', 0, 1.5], pan: ['Pan', -1, 1], x: ['Dot 1 X', -1, 1], y: ['Dot 1 Y', -1, 1], x2: ['Dot 2 X', -1, 1], y2: ['Dot 2 Y', -1, 1] };
for (const [k, [, min, max]] of Object.entries(LANES)) RANGE[k] = [min, max];
const lanesOf = t => t.mode === 'surround' ? ['volume', 'x', 'y', ...(t.dots === 2 ? ['x2', 'y2'] : [])] : t.mode === 'pan' ? ['volume', 'pan'] : ['volume'];

function automationLanes(owner) {
  const supported = master.buses?.includes(owner) ? ['volume'] : lanesOf(owner);
  const stored = Array.isArray(owner.autoLanes)
    ? owner.autoLanes
    : supported.filter(key => owner.auto?.[key]?.length);
  return [...new Set(stored.filter(key => supported.includes(key)))];
}

async function addAutomationLane(owner) {
  const available = lanesOf(owner).filter(key => !automationLanes(owner).includes(key));
  if (!available.length) return snack('All automation lanes have already been added');
  const labels = available.map(key => LANES[key][0]);
  const choice = await ask('Add automation lane', [...labels, 'Cancel']);
  const key = available[labels.indexOf(choice)];
  if (!key) return;
  owner.autoLanes = [...automationLanes(owner), key];
  owner.auto ||= {};
  owner.auto[key] ||= [];
  if (owner.hiddenLanes) delete owner.hiddenLanes[key];
  owner.showAuto = true;
  render();
  refresh();
}

const gainsFlat = gains;
gains = t => {
  if (t.mode === 'specific') return gainsFlat(t);
  // 7.1 has no overhead speakers: height widens the source across the ring
  const g = gainsFlat({ ...t, spread: Math.min(1, (t.spread || 0) + 0.6 * (t.height3d || 0)) });
  g[2] = Math.min(1, g[2] + (t.csend || 0));
  return g;
};

function removeAutoLane(owner, key, title) {
  if (key === 'volume' || key === 'pan') return;
  const hasPoints = owner.auto?.[key]?.length > 0;
  const proceed = () => {
    if (owner.auto) delete owner.auto[key];
    owner.autoLanes = automationLanes(owner).filter(lane => lane !== key);
    (owner.hiddenLanes ||= {})[key] = true;
    const visible = automationLanes(owner).filter(k => !owner.hiddenLanes?.[k]);
    if (!visible.length) owner.showAuto = false;
    render(); refresh();
  };
  if (hasPoints) ask(`Delete "${title} · ${LANES[key][0]}" automation and its points?`, ['Delete', 'Cancel']).then(ans => { if (ans === 'Delete') proceed(); });
  else proceed();
}

function laneRow(owner, key, width, title) {
  owner.lane = key;
  const el = autoRow(owner, width);
  delete owner.lane;
  el.classList.add('lanerow');
  const head = el.querySelector('.head');
  head.innerHTML = '';
  const name = head.appendChild(document.createElement('span'));
  name.textContent = `${title} · ${LANES[key][0]}`;
  name.title = name.textContent;
  if (key !== 'volume' && key !== 'pan') {
    const del = head.appendChild(make('button', 'delauto', '×'));
    del.title = 'Delete automation lane';
    del.onclick = e => { e.stopPropagation(); removeAutoLane(owner, key, title); };
  }
  const menuItems = [['Clear points', () => { if (owner.auto) owner.auto[key] = []; el._paint?.(); refresh(); }]];
  if (key !== 'volume' && key !== 'pan') menuItems.push(['Delete automation lane', () => removeAutoLane(owner, key, title)]);
  head.oncontextmenu = e => {
    e.preventDefault();
    popMenu(e.clientX, e.clientY, menuItems);
  };
  return el;
}
function allLanes() {
  const width = $('ruler').style.width;
  document.querySelectorAll('#stage .track').forEach((rowEl, i) => {
    const t = tracks[i], a = [...rowEl.querySelectorAll('.msa button')][2];
    t.lane = '';
    if (!a) return;
    a.classList.toggle('on', !!t.showAuto);
    a.onclick = e => {
      e.stopPropagation();
      t.showAuto = !t.showAuto;
      render();
    };
    if (t.showAuto) {
      const visible = automationLanes(t).filter(k => !t.hiddenLanes?.[k]);
      rowEl.after(...visible.map(k => laneRow(t, k, width, t.name || `Track ${i + 1}`)));
    }
  });
  [...document.querySelectorAll('#stage .autorow')].filter(r => r.querySelector('select[title="Connect to"]')).forEach((rowEl, i) => {
    const b = master.buses[i];
    if (!rowEl.querySelector('.busmsa')) {
      const group = make('div', 'msa busmsa');
      for (const [key, letter, title] of [['mute', 'mute', 'Mute'], ['solo', 'solo', 'Solo'], ['showAuto', 'automation', 'Automation']]) {
        const btn = group.appendChild(make('button', b[key] ? 'on' : ''));
        btn.innerHTML = icon(letter);
        btn.title = title;
        btn.onclick = e => {
          e.stopPropagation();
          b[key] = !b[key];
          if (key === 'showAuto' && b.showAuto) delete b.hiddenLanes;
          render(); if (key !== 'showAuto') refresh();
        };
      }
      rowEl.querySelector('.hline').insertBefore(group, rowEl.querySelector('.more'));
    }
    if (b.showAuto && !b.hiddenLanes?.volume) rowEl.after(laneRow(b, 'volume', width, busName(i)));
  });
}
const renderLanes = render;
render = () => {
  const view = $('stage'), top = view.scrollTop, left = view.scrollLeft;
  renderLanes();
  allLanes();
  view.scrollTop = top;
  view.scrollLeft = left;
  if (typeof cachePlayEls === 'function') cachePlayEls();
  _lastScrollLeft = left;
  redraw(true);
  moveHead();
};

// X / Y sliders, centre send and height in the surround panel
const surroundBase = surroundPanel;
surroundPanel = t => {
  surroundBase(t);
  const pad = $('pad');
  if (!pad) return;
  const dots = t.dots === 2 ? [['x', 'y'], ['x2', 'y2']] : [['x', 'y']];
  const slider = (k, label, min, max) => `<label>${label}<input type="range" data-p="${k}" min="${min}" max="${max}" step="0.01" value="${t[k] || 0}"></label>`;
  const box = make('div', 'xy', dots.map(([x, y], i) => slider(x, `Dot ${i + 1} X`, -1, 1) + slider(y, `Dot ${i + 1} Y`, -1, 1)).join('') +
    slider('csend', 'Center send', 0, 1) + slider('height3d', 'Height', 0, 1) + '<div class="elev" title="Height"><i></i></div>');
  pad.after(box);
  const lift = () => box.querySelector('.elev i').style.bottom = (t.height3d || 0) * 100 + '%';
  lift();
  box.querySelectorAll('input').forEach(el => el.oninput = () => {
    const k = el.dataset.p;
    t[k] = Number(el.value);
    if (['x', 'y', 'x2', 'y2'].includes(k) && typeof upsertAutoPoint === 'function') upsertAutoPoint(t, k, t[k]);
    lift(); remix();
  });
  box.querySelectorAll('input').forEach(el => el.onchange = () => panel());
  pad.querySelectorAll('.dot').forEach((dot, i) => dot.oncontextmenu = e => {
    e.preventDefault();
    popMenu(e.clientX, e.clientY, [['Add X and Y automation at playhead', () => {
      for (const k of dots[i]) {
        const list = (t.auto ||= {})[k] ||= [], old = list.find(p => Math.abs(p.t - head) < 0.01);
        if (old) old.v = t[k]; else list.push({ t: head, v: t[k] });
        list.sort((a, b) => a.t - b.t);
        t.autoLanes = [...new Set([...automationLanes(t), k])];
        if (t.hiddenLanes) delete t.hiddenLanes[k];
      }
      t.showAuto = true; render(); refresh();
    }]]);
  });
};
render();
