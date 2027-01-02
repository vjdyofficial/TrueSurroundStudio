// export dialog: format options, channel mapping, FFmpeg encoding
const EXPORT_CH = ['L', 'R', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR'];
const FOLD = [[1, 0], [0, 1], [.707, .707], [.5, .5], [.707, 0], [0, .707], [.707, 0], [0, .707]];
const KBPS = ['320', '256', '192', '128', '96'];

function askExport() {
  const last = JSON.parse(localStorage.getItem('export') || '{}');
  const d = document.body.appendChild(document.createElement('dialog'));
  const sel = (id, label, list, extra = '') => `<label class="${extra}">${label} <select id="x_${id}">${list.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>`;
  const box = (id, label, extra = '') => `<label class="${extra}">${label} <input type="checkbox" class="switch" id="x_${id}"></label>`;
  d.innerHTML = `<form method="dialog"><h4>Export</h4>
    ${sel('format', 'Format', ['wav', 'flac', 'mp3', 'ogg', 'm4a'].map(f => [f, f.toUpperCase()]))}
    ${sel('layout', 'Channels', [['stereo', 'Stereo downmix'], ['mono', 'Mono downmix'], ['all', '8 channels (7.1)'], ['picked', 'Only the ticked channels']])}
    <div id="x_map">${EXPORT_CH.map((n, i) => `<span>${n}<input type="checkbox" id="x_ch${i}" checked></span>`).join('')}</div>
    ${sel('rate', 'Sample rate', [48000, 44100, 96000, 32000].map(r => [r, r + ' Hz']))}
    ${sel('sinc', 'Sinc interpolation', [[32, 'Standard'], [64, 'High'], [256, 'Best'], [8, 'Fast']])}
    <label>Level (dB) <input type="number" id="x_gain" min="-24" max="12" step="0.5" value="0"></label>
    ${sel('depth', 'Bit depth', [['s16', '16 bit'], ['s24', '24 bit'], ['f32', '32 bit float']], 'for wav')}
    ${sel('endian', 'Byte order', [['le', 'Little endian (.wav)'], ['be', 'Big endian (.aiff)']], 'for wav')}
    ${sel('compress', 'Compression level', [5, 8, 0, 12].map(n => [n, n]), 'for flac')}
    ${sel('mode', 'Bitrate mode', [['cbr', 'Constant'], ['vbr', 'Variable (V0)'], ['abr', 'Average']], 'for mp3')}
    ${sel('kbps', 'Bitrate', KBPS.map(k => [k, k + ' kbps']), 'for mp3 ogg m4a')}
    ${box('nojoint', 'Do not use joint stereo', 'for mp3')}
    <p id="x_note"></p><button value="ok">Export</button> <button value="">Cancel</button></form>`;
  const all = [...d.querySelectorAll('select, input')], key = el => el.id.slice(2);
  for (const el of all) if (last[key(el)] !== undefined) el[el.type === 'checkbox' ? 'checked' : 'value'] = last[key(el)];
  const read = () => Object.fromEntries(all.map(el => [key(el), el.type === 'checkbox' ? el.checked : el.value]));
  const update = () => {
    const f = d.querySelector('#x_format').value;
    d.querySelectorAll('[class*=for]').forEach(l => l.hidden = !l.classList.contains(f));
  };
  d.querySelector('#x_format').onchange = update;
  update(); d.showModal();
  return new Promise(done => d.onclose = () => {
    const o = read(); d.remove();
    if (d.returnValue !== 'ok') return done(null);
    localStorage.setItem('export', JSON.stringify(o));
    done(o);
  });
}

// turns the 8 channel render into interleaved float samples
function mapChannels(buf, o) {
  const on = EXPORT_CH.map((n, i) => o['ch' + i]);
  const src = EXPORT_CH.map((n, i) => buf.getChannelData(i));
  let mix;
  if (o.layout === 'all') mix = src.map((d, i) => [[d, on[i] ? 1 : 0]]);
  else if (o.layout === 'picked') mix = src.map((d, i) => [[d, 1]]).filter((x, i) => on[i]);
  else {
    const side = s => src.map((d, i) => [d, on[i] ? FOLD[i][s] : 0]).filter(x => x[1]);
    mix = [side(0), side(1)];
    if (o.layout === 'mono') mix = [[...mix[0], ...mix[1]].map(([d, g]) => [d, g / 2])];
  }
  const out = new Float32Array(buf.length * mix.length);
  mix.forEach((parts, c) => {
    for (const [d, g] of parts) if (g) for (let i = 0; i < buf.length; i++) out[i * mix.length + c] += d[i] * g;
  });
  return { out, channels: mix.length };
}

function ffmpegArgs(o, channels) {
  const br = o.kbps + 'k';
  const codec = {
    wav: ['-c:a', `pcm_${o.depth}${o.endian}`],
    flac: ['-c:a', 'flac', '-compression_level', o.compress, '-sample_fmt', 's32'],
    mp3: ['-c:a', 'libmp3lame', ...(o.mode === 'vbr' ? ['-q:a', '0'] : o.mode === 'abr' ? ['-abr', '1', '-b:a', br] : ['-b:a', br]), '-joint_stereo', o.nojoint ? '0' : '1'],
    ogg: ['-c:a', 'libvorbis', ...(channels > 2 ? ['-q:a', '5'] : ['-b:a', br])], // fixed bitrate fails above stereo
    m4a: ['-c:a', 'aac', '-b:a', br]
  }[o.format];
  return ['-af', `volume=${Number(o.gain) || 0}dB,aresample=${o.rate}:filter_size=${o.sinc}`, ...codec, '-ar', o.rate, '-ac', String(channels)];
}

exportMix = async function () {
  if (!end()) throw new Error('Import something first.');
  const o = await askExport();
  if (!o) return;
  const count = EXPORT_CH.filter((n, i) => o['ch' + i]).length;
  if (!count) throw new Error('Tick at least one channel.');
  if (o.format === 'mp3' && (o.layout === 'all' || (o.layout === 'picked' && count > 2))) throw new Error('MP3 holds 1 or 2 channels. Pick a downmix or another format.');
  const ext = o.format === 'wav' && o.endian === 'be' ? 'aiff' : o.format;
  const r = await ipcRenderer.invoke('save', { defaultPath: 'mix.' + ext, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  if (r.canceled) return;
  status('Rendering...'); $('busy').hidden = false; exportState('Exporting: rendering…');
  const tail = Math.max(0, ...tracks.map(t => t.release)) + 4;
  const off = new OfflineAudioContext(8, Math.ceil((end() + tail) * ctx.sampleRate), ctx.sampleRate);
  off.destination.channelInterpretation = 'discrete';
  await schedule(off, 0, false, false);
  const { out, channels } = mapChannels(await off.startRendering(), o);
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mt-')), raw = path.join(dir, 'mix.f32');
  try {
    await fs.promises.writeFile(raw, Buffer.from(out.buffer));
    const input = ['-y', '-f', 'f32le', '-ar', String(ctx.sampleRate), '-ac', String(channels), '-i', raw];
    exportState('Exporting: encoding 0%');
    const lines = lrcText(), tags = lines ? ['-metadata', `${o.format === 'mp3' ? 'lyrics-eng' : 'lyrics'}=${lines}`] : [];
    const total = out.length / channels / ctx.sampleRate;
    await new Promise((ok, no) => {
      const child = execFile(ffmpeg, [...input, ...ffmpegArgs(o, channels), ...tags, r.filePath], { maxBuffer: 64 * 1024 * 1024 }, (err, so, se) => err ? no(new Error(se.trim().split('\n').pop())) : ok());
      child.stderr.on('data', chunk => {
        const m = /time=(\d+):(\d+):([\d.]+)/.exec(String(chunk));
        if (m) exportState(`Exporting: encoding ${Math.min(100, Math.round((m[1] * 3600 + m[2] * 60 + +m[3]) / total * 100))}%`);
      });
    });
    if (lines) await fs.promises.writeFile(r.filePath.replace(/\.[^.\/]+$/, '') + '.lrc', lines);
  } catch (e) { exportState('Export failed'); throw e; }
  finally { await fs.promises.rm(dir, { recursive: true, force: true }); $('busy').hidden = true; }
  snack('Export done'); status(); exportState('Export done'); setTimeout(exportState, 4000);
};
