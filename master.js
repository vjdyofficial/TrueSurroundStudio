// master track (volume + effects on the 8 channel mix) and meters
const meterBus = ctx.createGain();
meterBus.channelCount = 8; meterBus.channelCountMode = 'explicit'; meterBus.channelInterpretation = 'discrete';

function masterStrip(ac, bus, made, live) {
  master.fx.forEach(i => i.values ||= {});
  const out = ac.createGain();
  out.channelCount = 8; out.channelCountMode = 'explicit'; out.channelInterpretation = 'discrete';
  const sum = ac.createGain(); // tracks and effects track returns meet here
  sum.channelCount = 8; sum.channelCountMode = 'explicit'; sum.channelInterpretation = 'discrete';
  bus.connect(sum); ac.fxSum = sum;
  let node = sum;
  for (const b of master.buses || []) if (regionOf(b)) node = adjust(ac, node, b, made);
  buildChain(ac, master.fx, node, made).connect(out);
  ac.masterOut = out;
  out.gain.value = master.volume;
  if (live) { out.connect(meterBus); ac.masterGain = out; }
  return out;
}

(function meterPanel() {
  const box = document.createElement('div');
  box.innerHTML = `<h4>Master</h4><input type="range" id="mvol" min="0" max="1.5" step="0.01" value="1" title="Master volume">
    <button id="mfx">Master effects</button>
    <div class="db8">${['L', 'R', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR'].map((n, i) => `<div class="gainmeter_db" data-labelshorten="${n}" data-channel="${i}"><i></i></div>`).join('')}</div>
    <div class="vumeter_container">${['left', 'right'].map(c => `<div class="vumeter_wrapper" data-channel="${c}"><div class="needle" id="${c}vu"></div><div class="needlesupport"></div></div>`).join('')}</div>
    <select id="lmode">${['peak', 'rms', 'lufs', 'youtube', 'disney'].map(m => `<option>${m}</option>`).join('')}</select>
    <div id="lread"></div>`;
  $('rack').before(box);
  $('mvol').oninput = e => {
    master.volume = Number(e.target.value);
    if (typeof upsertAutoPoint === 'function') upsertAutoPoint(master, 'volume', master.volume);
    if (ctx.masterGain) ctx.masterGain.gain.value = master.volume;
    if (typeof syncSliderDb === 'function') syncSliderDb(e.target);
  };
  $('mfx').onclick = () => { masterView = !masterView; busView = -1; rack(); };
  const vu = new (load('VUMeter', 'VUMeter'))(ctx, meterBus, { sum: 'avg', onUpdate: m => {
    for (const [id, s] of [['leftvu', 'L'], ['rightvu', 'R']]) {
      $(id).style.transform = `rotate(${m['level' + s] * 90 - 45}deg)`;
      $(id).parentElement.dataset.peaking = m['isRed' + s];
    }
  } });
  vu.changeSum("avg");
  const loud = new (load('LoudnessMeter', 'LoudnessMeter'))(ctx, meterBus);
  loud.onUpdate = (channels, total) => $('lread').textContent = total ? total.text : channels.slice(0, 2).map(c => c.text).join('  |  ');
  $('lmode').onchange = e => loud.setMode(e.target.value);

  // Visualizer (4 modes: spectrogram, spectrum, oscilloscope, waveform + pause/start toggle)
  const visBox = document.createElement('div');
  visBox.id = 'visbox';
  visBox.innerHTML = `<div class="visbar">
      <select id="vismode" title="Visualizer mode">
        <option value="spectrum">Spectrum</option>
        <option value="spectro">Spectrogram</option>
        <option value="scope">Oscilloscope</option>
        <option value="wave">Waveform</option>
      </select>
      <button id="vispause" title="Pause / Resume visualizer">Pause</button>
    </div>
    <canvas id="viscanvas" width="276" height="110"></canvas>`;
  box.appendChild(visBox);

  const visAnalyser = ctx.createAnalyser();
  visAnalyser.fftSize = 1024;
  visAnalyser.smoothingTimeConstant = 0.7;
  meterBus.connect(visAnalyser);
  const visFreq = new Uint8Array(visAnalyser.frequencyBinCount);
  const visTime = new Uint8Array(visAnalyser.fftSize);
  const vis = new (load('Visualizer', 'Visualizer'))($('viscanvas'));
  vis.setColors({
    micDark: '#ff4c96', micLight: '#ff4c96',
    samplerDark: '#fdd446', samplerLight: '#fdd446',
    listenDark: '#4fffae', listenLight: '#4fffae',
    scopeColor: '#7fb0cf', scopeColoronRecord: '#ff4c96'
  });

  let visMode = 'spectrum', visPaused = false;
  $('vismode').onchange = e => { visMode = e.target.value; };
  $('vispause').onclick = () => {
    visPaused = !visPaused;
    $('vispause').textContent = visPaused ? 'Start' : 'Pause';
    $('vispause').classList.toggle('on', visPaused);
  };

  // one analyser per channel for the 8 channel meter (-60..0 dBFS)
  const split = ctx.createChannelSplitter(8), data = new Float32Array(1024);
  meterBus.connect(split);
  const meters = [...box.querySelectorAll('.gainmeter_db i')].map((cover, i) => {
    const an = ctx.createAnalyser(); an.fftSize = 1024; split.connect(an, i);
    return { an, cover, level: 0 };
  });
  (function draw() {
    for (const m of meters) {
      m.an.getFloatTimeDomainData(data);
      const peak = data.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
      m.level = Math.max(m.level - 0.012, 1 + 20 * Math.log10(peak + 1e-9) / 60, 0);
      m.cover.style.height = `calc((100% - 20px) * ${1 - Math.min(1, m.level)})`;
    }
    if (!visPaused) {
      if (visMode === 'spectrum' || visMode === 'spectro') {
        visAnalyser.getByteFrequencyData(visFreq);
        if (visMode === 'spectrum') vis.drawSpectrum(visFreq);
        else vis.drawSpectrogram(visFreq);
      } else {
        visAnalyser.getByteTimeDomainData(visTime);
        if (visMode === 'scope') vis.drawScope(visTime, 1);
        else vis.drawWaveform(visTime);
      }
    }
    requestAnimationFrame(draw);
  })();
})();
