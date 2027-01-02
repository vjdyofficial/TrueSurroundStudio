// multi selection, clipboard, drag and drop, save / save as, export dialog
let projectPath = null, clipboard = [];
const picked = new Set();
function snack(text) {
  let el = document.querySelector('.snackbar');
  if (!el) { el = document.body.appendChild(document.createElement('div')); el.className = 'snackbar'; }
  el.hidden = false;
  el.textContent = text; el.classList.add('show');
  clearTimeout(el.timer); el.timer = setTimeout(() => el.hidden = true, 2500);
}
const allClips = () => tracks.flatMap(t => t.clips);
const chosen = () => allClips().filter(c => picked.has(c));
function paintSelection() { document.querySelectorAll('.clip').forEach(el => el.classList.toggle('sel', picked.has(el.clip))); }
function copy() {
  const list = chosen();
  if (!list.length) return;
  const first = Math.min(...list.map(c => c.start)), top = tracks.findIndex(t => t.clips.some(c => picked.has(c)));
  clipboard = tracks.flatMap((t, i) => t.clips.filter(c => picked.has(c)).map(c => ({ row: i - top, clip: { ...c, start: c.start - first } })));
  snack(`Copied ${list.length} clip(s)`);
}
function paste() {
  if (!clipboard.length) return;
  picked.clear();
  for (const { row, clip } of clipboard) {
    while (tracks.length <= cur + row) tracks.push(newTrack());
    const c = { ...clip, start: head + clip.start };
    tracks[cur + row].clips.push(c); picked.add(c); sel = c;
  }
  render(); refresh();
}
function removeTrack(i) {
  const was = !!playing; stop();
  tracks.splice(i, 1); if (!tracks.length) tracks.push(newTrack());
  cur = Math.min(cur, tracks.length - 1); picked.clear(); sel = null;
  render(); if (was) run(play)();
}
async function save(as) {
  let file = projectPath;
  if (as || !file) {
    const r = await ipcRenderer.invoke('save', { defaultPath: file || 'project.truesrs', filters: [{ name: 'TrueSurround project', extensions: ['truesrs'] }] });
    if (r.canceled) return;
    file = r.filePath;
  }
  await writeProject(file, [...tracks, { ...master, isMaster: true, clips: [] }]);
  projectPath = file; markSaved(); snack('Project saved');
}
async function open() {
  const r = await pick('TrueSurround project', ['truesrs']);
  if (r.canceled) return;
  const data = await readProject(r.filePaths[0]);
  if (typeof window.convertLegacyVideoTracks === 'function') await window.convertLegacyVideoTracks(data);
  for (const c of data.flatMap(t => t.clips)) if (c.file) await getBuffer(c.file);
  stop(); master = data.find(t => t.isMaster) || { volume: 1, fx: [] };
  $('mvol').value = master.volume; masterView = false; busView = -1; syncTempo(); tracks = data.filter(t => !t.isMaster); cur = 0; sel = null; head = 0; picked.clear(); projectPath = r.filePaths[0]; render(); markSaved();
}
async function addFiles(files) {
  let at = head;
  for (const source of files) {
    const file = typeof source === 'string' ? source : source.file;
    await getBuffer(file);
    const dur = cache.get(file).duration;
    const name = typeof source === 'string' ? path.basename(file) : source.name;
    if (!tracks[cur]) tracks[cur = 0] = newTrack('stereo');
    tracks[cur].clips.push({ file, name, start: at, offset: 0, dur }); at += dur;
  }
  render(); refresh();
}
// Drop audio files and videos with extractable audio from the file manager.
window.ondragover = e => e.preventDefault();
window.ondrop = e => {
  e.preventDefault();
  const { webUtils } = require('electron');
  const files = [...e.dataTransfer.files].map(f => webUtils.getPathForFile(f)).filter(f => /\.(wav|mp3|flac|ogg|m4a|mp4|mkv|mov|webm|avi|m4v|wmv|flv|mpg|mpeg)$/i.test(f));
  const row = e.target.closest('.track');
  if (row) cur = [...document.querySelectorAll('.track')].indexOf(row);
  if (files.length) run(() => addFiles(files))();
};
// export options for FFmpeg
const RATES = ['128k', '192k', '256k', '320k'];
const OPTIONS = {
  wav: { 'Bit depth': { '16 bit': ['-c:a', 'pcm_s16le'], '24 bit': ['-c:a', 'pcm_s24le'], '32 bit float': ['-c:a', 'pcm_f32le'] } },
  flac: { Compression: Object.fromEntries([5, 0, 8].map(n => ['Level ' + n, ['-c:a', 'flac', '-compression_level', String(n)]])) },
  mp3: { 'LAME quality': { '320k CBR': ['-c:a', 'libmp3lame', '-b:a', '320k'], '192k CBR': ['-c:a', 'libmp3lame', '-b:a', '192k'], 'VBR V0': ['-c:a', 'libmp3lame', '-q:a', '0'], 'VBR V2': ['-c:a', 'libmp3lame', '-q:a', '2'] } },
  ogg: { 'Vorbis quality': Object.fromEntries([6, 4, 8, 10].map(n => ['q' + n, ['-c:a', 'libvorbis', '-q:a', String(n)]])) },
  m4a: { 'AAC bitrate': Object.fromEntries(RATES.reverse().map(r => [r, ['-c:a', 'aac', '-b:a', r]])) }
};
function askExport() {
  const d = document.createElement('dialog');
  d.innerHTML = `<form method="dialog"><h4>Export</h4><label>Format <select id="xf">${Object.keys(OPTIONS).map(f => `<option>${f}</option>`).join('')}</select></label>
    <label><span id="xl"></span> <select id="xo"></select></label><label>Sample rate <select id="xr"><option>48000</option><option>44100</option></select></label>
    <button value="">Cancel</button> <button value="ok">Export</button></form>`;
  document.body.appendChild(d);
  const q = s => d.querySelector(s);
  const fill = () => { const [label, list] = Object.entries(OPTIONS[q('#xf').value])[0]; q('#xl').textContent = label; q('#xo').replaceChildren(...Object.keys(list).map(k => new Option(k))); };
  q('#xf').onchange = fill; fill(); d.showModal();
  return new Promise(done => d.onclose = () => {
    const ext = q('#xf').value;
    done(d.returnValue === 'ok' ? { ext, args: [...Object.values(OPTIONS[ext])[0][q('#xo').value], '-ar', q('#xr').value] } : null);
    d.remove();
  });
}
// unsaved change tracking, used by the exit prompt
const snapshot = () => JSON.stringify([tracks, master]);
let savedState = null;
const markSaved = () => savedState = snapshot();
const isDirty = () => snapshot() !== savedState && (tracks.some(t => t.clips.length) || projectPath !== null);
