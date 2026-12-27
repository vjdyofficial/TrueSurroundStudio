// Surround Spectator, meter mode, 5.1 / 7.1 panning and recording formats
const FULL = { itu: [...LAYOUTS.itu], smpte: [...LAYOUTS.smpte] };
function applyChannelMode() {
  const five = prefs().surround === '5.1';
  for (const name of ['itu', 'smpte']) LAYOUTS[name].splice(0, 8, ...FULL[name]);
  if (five) for (const name of ['itu', 'smpte']) LAYOUTS[name][6] = LAYOUTS[name][7] = null;
  if (five) { LAYOUTS.itu[4] = polar(-110); LAYOUTS.itu[5] = polar(110); }
  return five;
}
function applyMeterMode() {
  const select = $('lmode');
  if (!select) return;
  select.hidden = true; // chosen in Settings now
  select.value = prefs().meter || 'peak';
  select.dispatchEvent(new Event('change'));
}

// all speakers around the listener, lit by their live level
(function spectator() {
  const box = document.createElement('details');
  box.open = true;
  box.innerHTML = summary('output', 'Surround Spectator') + '<svg id="spec" viewBox="0 0 240 240"></svg>';
  $('rack').before(box);
  const svg = box.querySelector('svg'), split = ctx.createChannelSplitter(8), data = new Float32Array(512);
  meterBus.connect(split);
  const analysers = CH.map((n, i) => { const a = ctx.createAnalyser(); a.fftSize = 512; split.connect(a, i); return a; });
  let shown = [];
  const build = () => {
    const pos = LAYOUTS.itu.map((p, i) => i === 3 ? [0, -0.45] : p);
    svg.innerHTML = '<circle class="ring" cx="120" cy="120" r="88"/><circle class="head" cx="120" cy="120" r="12"/><path class="head" d="M114 110L120 100L126 110Z"/>' +
      pos.map((p, i) => p ? `<g transform="translate(${120 + p[0] * 92} ${120 - p[1] * 92})"><circle class="glow" data-i="${i}" r="6"/><circle class="core" r="11"/><text y="3">${CH[i]}</text></g>` : '').join('');
    shown = [...svg.querySelectorAll('.glow')];
  };
  window.buildSpectator = build;
  build();
  const levels = Array(8).fill(0);
  (function draw() {
    if (box.open) for (const el of shown) {
      const i = Number(el.dataset.i);
      analysers[i].getFloatTimeDomainData(data);
      const peak = data.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
      levels[i] = Math.max(levels[i] - 0.02, 1 + 20 * Math.log10(peak + 1e-9) / 60, 0);
      el.setAttribute('r', 11 + 17 * Math.min(1, levels[i]));
    }
    requestAnimationFrame(draw);
  })();
})();

// convert a recorded take to the chosen format
async function convertTake(file) {
  const s = prefs(), format = s.recFormat || 'wav';
  if (format === 'webm') return file;
  const out = file.replace(/webm$/, format), kbps = (s.recBitrate || '320') + 'k', q = s.recQuality || 's24';
  const codec = {
    wav: ['-c:a', `pcm_${q}le`], flac: ['-c:a', 'flac', '-sample_fmt', q === 's16' ? 's16' : 's32'],
    mp3: ['-c:a', 'libmp3lame', '-b:a', kbps], ogg: ['-c:a', 'libvorbis', '-b:a', kbps], m4a: ['-c:a', 'aac', '-b:a', kbps]
  }[format];
  await new Promise((ok, no) => execFile(ffmpeg, ['-y', '-i', file, ...codec, '-ar', s.recRate || '48000', out], (err, so, se) => err ? no(new Error(se.trim().split('\n').pop())) : ok()));
  await fs.promises.rm(file, { force: true });
  return out;
}

ipcRenderer.on('settings-changed', () => { applyChannelMode(); applyMeterMode(); window.buildSpectator(); panel(); refresh(); });
applyChannelMode(); applyMeterMode(); window.buildSpectator(); panel();
