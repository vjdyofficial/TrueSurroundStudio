// opened files, device changes, Generate menu, dB readouts
async function openPath(file) {
  if (/\.truesrsfx$/i.test(file)) {
    if (typeof loadFxPresetFile === 'function') await loadFxPresetFile(file);
    return;
  }
  if (/\.truesrs$/i.test(file)) {
    if (!(await safeToLeave())) return;
    const data = await readProject(file);
    if (typeof window.convertLegacyVideoTracks === 'function') await window.convertLegacyVideoTracks(data);
    for (const c of data.flatMap(t => t.clips)) if (c.file) await getBuffer(c.file);
    stop(); master = data.find(t => t.isMaster) || { volume: 1, fx: [] };
    tracks = data.filter(t => !t.isMaster); cur = 0; head = 0; sel = null; picked.clear(); busView = -1; masterView = false;
    projectPath = file; $('mvol').value = master.volume; syncTempo(); render(); resetHistory();
  } else if (/\.midi?$/i.test(file)) {
    await importMidiFile(file);
  } else await addFiles([file]);
}
ipcRenderer.on('file', (e, file) => run(() => openPath(file))());

// tell the person when a new audio device is plugged in
let known = null;
async function scanDevices(notify) {
  const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind.startsWith('audio') && !['default', 'communications'].includes(d.deviceId));
  const fresh = known ? list.filter(d => !known.has(d.kind + d.deviceId)) : [];
  known = new Set(list.map(d => d.kind + d.deviceId));
  if (!notify || !fresh.length || document.querySelector('dialog[open]')) return;
  const names = fresh.map(d => d.label || (d.kind === 'audioinput' ? 'New input' : 'New output'));
  const box = document.createElement('i'); box.textContent = names.join(', '); // escape device names
  if (await ask(`New audio device: ${box.innerHTML}`, ['Change device', 'Ignore']) === 'Change device') ipcRenderer.send('open-settings');
}
scanDevices(false);
navigator.mediaDevices.addEventListener('devicechange', () => run(() => scanDevices(true))());

// Generate menu: noise or a tone, added at the playhead on the selected track
function generate(kind) {
  const d = document.body.appendChild(document.createElement('dialog'));
  const list = kind === 'noise' ? ['white', 'pink', 'brown'] : ['sine', 'square', 'sawtooth', 'triangle'];
  d.innerHTML = `<form method="dialog"><h4>Generate ${kind}</h4><label>Type <select id="g_type">${list.map(v => `<option>${v}</option>`).join('')}</select></label>
    ${kind === 'noise' ? '' : '<label>Frequency (Hz) <input type="number" id="g_freq" min="20" max="20000" value="440"></label>'}
    <label>Length (s) <input type="number" id="g_len" min="0.1" max="600" step="0.1" value="5"></label>
    <label>Level (dB) <input type="number" id="g_db" min="-60" max="0" value="-12"></label><button value="ok">Generate</button> <button value="">Cancel</button></form>`;
  d.showModal();
  d.onclose = () => run(async () => {
    const val = id => d.querySelector('#g_' + id)?.value;
    d.remove();
    if (d.returnValue !== 'ok') return;
    const type = val('type'), sr = ctx.sampleRate, n = Math.round(Math.max(0.1, Math.min(600, +val('len') || 5)) * sr);
    const amp = 10 ** (Math.min(0, +val('db')) / 20), freq = +val('freq') || 440, data = new Float32Array(n);
    let low = 0, b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1, p = (i * freq / sr) % 1;
      let v;
      if (type === 'white') v = w;
      else if (type === 'brown') v = (low = (low + 0.02 * w) / 1.02) * 3.5;
      else if (type === 'pink') { b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527; v = (b0 + b1 + b2 + w * 0.1848) * 0.2; }
      else if (type === 'sine') v = Math.sin(2 * Math.PI * p);
      else if (type === 'square') v = p < 0.5 ? 1 : -1;
      else if (type === 'sawtooth') v = 2 * p - 1;
      else v = 1 - 4 * Math.abs(p - 0.5);
      data[i] = Math.max(-1, Math.min(1, v)) * amp;
    }
    const head_ = Buffer.alloc(44);
    head_.write('RIFF'); head_.writeUInt32LE(36 + n * 4, 4); head_.write('WAVEfmt ', 8); head_.writeUInt32LE(16, 16); head_.writeUInt16LE(3, 20); head_.writeUInt16LE(1, 22);
    head_.writeUInt32LE(sr, 24); head_.writeUInt32LE(sr * 4, 28); head_.writeUInt16LE(4, 32); head_.writeUInt16LE(32, 34); head_.write('data', 36); head_.writeUInt32LE(n * 4, 40);
    const file = path.join(os.tmpdir(), `${type}-${Date.now()}.wav`);
    await fs.promises.writeFile(file, Buffer.concat([head_, Buffer.from(data.buffer)]));
    await addFiles([file]);
  })();
}
Object.assign(extraCommands, { 'gen-noise': () => generate('noise'), 'gen-osc': () => generate('oscillator') });

// volume sliders read in decibels (scoped updates instead of a heavy global MutationObserver)
const gainText = g => g <= 0.001 ? '-60.0 dB' : (20 * Math.log10(g)).toFixed(1) + ' dB';
const VOLUME = '[data-k=volume], [data-k=lfe], [data-bus], [data-o=level], #mvol, .busrow input';
function showDb(el) {
  if (!el) return;
  let out = el.nextElementSibling;
  if (!out?.matches('output.db')) { out = document.createElement('output'); out.className = 'db'; el.after(out); }
  const text = gainText(Number(el.value));
  if (out.textContent !== text) out.textContent = text;
}
function syncSliderDb(el) { showDb(el); }
const paintDb = (root = document) => root.querySelectorAll(VOLUME).forEach(showDb);
document.addEventListener('input', e => e.target.matches?.(VOLUME) && showDb(e.target));
paintDb();
ipcRenderer.send('renderer-ready');

// "Loading project…" while any .truesrs is read and its audio decoded (also locks the menu bar)
function loadingOverlay(on, text = 'Loading project…') {
  $('loading')?.remove();
  $('busy').hidden = !on;
  ipcRenderer.send('busy', !!on);
  if (!on) return;
  const el = document.body.appendChild(document.createElement('div'));
  el.id = 'loading';
  el.innerHTML = '<div></div><div class="progress indeterminate"><div class="progress-bar"></div></div>';
  el.firstChild.textContent = text;
}
const readBase = readProject;
readProject = async file => {
  loadingOverlay(true);
  await new Promise(r => requestAnimationFrame(() => setTimeout(r))); // let it paint first
  return readBase(file);
};
const openBase = open, openPathBase = openPath;
open = async () => { try { await openBase(); } finally { loadingOverlay(false); } };
openPath = async file => { try { await openPathBase(file); } finally { loadingOverlay(false); } };
