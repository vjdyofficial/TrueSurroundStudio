// undo/redo, new project, unsaved prompt, loading, clip menu, reverse, icons
const svgIcon = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="${d}"/></svg>`;
playLabel = on => { $('play').innerHTML = svgIcon(on ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M8 5v14l11-7z'); $('play').title = on ? 'Pause (Space)' : 'Play (Space)'; };
$('record').innerHTML = svgIcon('M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z');
playLabel(false);

// history
let past = [], future = [], latest = snapshot(), held = false;
addEventListener('pointerdown', () => held = true, true);
addEventListener('pointerup', () => held = false, true);
function record_history() {
  const now = snapshot();
  if (held || now === latest) return;
  past.push(latest); if (past.length > 50) past.shift();
  latest = now; future = [];
}
setInterval(record_history, 300);
function travel(from, to) {
  record_history();
  if (!from.length) return snack('Nothing to change');
  to.push(latest); latest = from.pop();
  const was = !!playing; stop();
  [tracks, master] = JSON.parse(latest);
  cur = Math.min(cur, tracks.length - 1); picked.clear(); sel = null; busView = -1; masterView = false;
  $('mvol').value = master.volume; syncTempo(); render(); if (was) run(play)();
}
const resetHistory = () => { past = []; future = []; latest = snapshot(); markSaved(); };

// unsaved changes prompt (a <dialog>, so keyboard focus is not lost)
function ask(message, buttons) {
  const d = document.body.appendChild(document.createElement('dialog'));
  d.innerHTML = `<form method="dialog"><p>${message}</p>${buttons.map(b => `<button value="${b}">${b}</button> `).join('')}</form>`;
  d.showModal();
  return new Promise(done => d.onclose = () => { done(d.returnValue); d.remove(); });
}
async function safeToLeave() {
  if (!isDirty()) return true;
  const a = await ipcRenderer.invoke('confirm-save');
  if (a === 'Save') { await save(false); return !isDirty(); }
  return a === "Don't save";
}
async function newProject() {
  if (!(await safeToLeave())) return;
  loadingOverlay(true, 'Creating project…');
  await new Promise(r => setTimeout(r, 600));
  loadingOverlay(false);
  stop(); tracks = [newTrack()]; master = { volume: 1, fx: [] }; projectPath = null;
  cur = 0; head = 0; sel = null; picked.clear(); busView = -1; masterView = false;
  $('stage').scrollLeft = 0; $('stage').scrollTop = 0;
  $('mvol').value = 1; syncTempo(); render(); resetHistory();
  iconButtons(); trackHeads();
  $('stage').scrollLeft = 0; $('stage').scrollTop = 0;
}
async function openProject() {
  if (!(await safeToLeave())) return;
  const before = tracks;
  await open();
  if (tracks !== before) resetHistory();
}
$('open').onclick = run(openProject);

// reversed clips use a reversed copy of the audio; offset is measured in that copy
const reversedName = f => f + '#reversed';
function makeReversed(file) {
  if (cache.has(reversedName(file))) return;
  const a = cache.get(file), b = ctx.createBuffer(a.numberOfChannels, a.length, a.sampleRate);
  for (let c = 0; c < a.numberOfChannels; c++) b.copyToChannel(a.getChannelData(c).slice().reverse(), c);
  cache.set(reversedName(file), b);
}
const bufferOf = c => {
  const b = shifted(sourceOf(c), c.speed || 1, 1);
  if (!b) prepareShift(sourceOf(c), c.speed, 1).then(() => render()).catch(e => status('Error: ' + e.message));
  return b;
};
function reverseClips() {
  for (const c of chosen().filter(c => c.file)) {
    c.offset = Math.max(0, bufferOf(c).duration - c.offset - c.dur);
    c.reverse = !c.reverse;
  }
  render(); refresh();
}

function deselect() { picked.clear(); sel = null; paintSelection(); }
function duplicate() {
  const list = chosen();
  if (!list.length) return;
  const span = Math.max(...list.map(c => c.start + c.dur)) - Math.min(...list.map(c => c.start));
  const copies = [];
  for (const t of tracks) for (const c of t.clips.filter(c => picked.has(c))) { const n = { ...c, start: c.start + span }; t.clips.push(n); copies.push(n); }
  picked.clear(); copies.forEach(c => picked.add(c)); sel = copies[0];
  render(); refresh();
}

// right click menu on clips and lanes
const closeMenu = () => $('ctxmenu')?.remove();
addEventListener('pointerdown', e => { if (!e.target.closest('#ctxmenu')) closeMenu(); });
$('stage').addEventListener('contextmenu', e => {
  const lane = e.target.closest('.track .lane');
  if (!lane) return;
  e.preventDefault(); closeMenu();
  const clip = e.target.closest('.clip')?.clip;
  cur = [...document.querySelectorAll('.track')].indexOf(lane.parentElement);
  if (clip && !picked.has(clip)) { picked.clear(); picked.add(clip); }
  if (clip) { sel = clip; paintSelection(); }
  const at = snapTime((e.clientX - lane.getBoundingClientRect().left) / PX);
  const items = clip ? [['Split here', () => { head = at; split(); }], ['Copy', copy], ['Duplicate', duplicate], ['Reverse', reverseClips], ['Speed…', setSpeed], ...(clip.notes ? [['Piano Roll…', () => pianoRoll(clip)]] : []), ['Delete', del]] : [];
  items.push(['Paste here', () => { head = at; paste(); }]);
  const menu = document.body.appendChild(document.createElement('div'));
  menu.id = 'ctxmenu';
  for (const [label, action] of items) {
    const b = menu.appendChild(document.createElement('button'));
    b.textContent = label; b.onclick = () => { closeMenu(); run(action)(); };
  }
  menu.style.left = Math.min(e.clientX, innerWidth - 170) + 'px';
  menu.style.top = Math.min(e.clientY, innerHeight - menu.offsetHeight - 8) + 'px';
});

// clicking empty space below the tracks
$('stage').addEventListener('pointerdown', e => {
  if (e.target !== $('stage') || e.offsetX >= $('stage').clientWidth) return;
  deselect(); $('side').innerHTML = '<p id="nothing">Nothing to inspect</p>';
});
document.addEventListener('click', e => { if ($('nothing') && e.target.closest('.track .head')) render(); });

Object.assign(KEYS, { 'mod+KeyN': 'new', 'mod+KeyZ': 'undo', 'mod+shift+KeyZ': 'redo', 'mod+KeyY': 'redo', 'mod+KeyD': 'deselect', 'mod+KeyJ': 'duplicate' });
Object.assign(extraCommands, { new: newProject, open: openProject, undo: () => travel(past, future), redo: () => travel(future, past), deselect, duplicate });

// toolbar buttons
for (const [id, label, title] of [['redo', '↷', 'Redo Ctrl+Shift+Z'], ['undo', '↶', 'Undo Ctrl+Z'], ['new', 'New', 'New project Ctrl+N']]) {
  const b = document.createElement('button');
  b.id = id; b.textContent = label; b.title = title; b.onclick = run(extraCommands[id]);
  $('open').before(b);
}
resetHistory();
