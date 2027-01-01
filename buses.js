// effects tracks: shared effect chains that tracks send to. Saved inside master.buses
function renderBuses() {
  let box = $('buses');
  if (!box) { box = document.createElement('div'); box.id = 'buses'; $('rack').before(box); }
  master.buses ||= [];
  box.innerHTML = '<h4>Effects tracks</h4><button id="addbus">Add effects track</button>';
  master.buses.forEach((b, i) => {
    const row = box.appendChild(document.createElement('div'));
    row.className = 'busrow' + (busView === i ? ' active' : '');
    row.innerHTML = `<button class="${busView === i ? 'on' : ''}">${b.name || 'FX ' + (i + 1)}</button><input type="range" min="0" max="1.5" step="0.01" value="${b.volume}" title="Return level"><button title="Delete">×</button>`;
    const [edit, level, remove] = row.children;
    const selectBus = () => {
      busView = i; masterView = false; unselected = false;
      if (typeof setPropsOpen === 'function') setPropsOpen(true);
      rack(); panel();
    };
    row.onclick = e => {
      if (e.target === level || e.target === remove) return;
      selectBus();
    };
    edit.onclick = e => { e.stopPropagation(); selectBus(); };
    level.oninput = () => {
      const v = Number(level.value);
      b.volume = v;
      if (typeof upsertAutoPoint === 'function') upsertAutoPoint(b, 'volume', v);
      if (typeof syncSliderDb === 'function') syncSliderDb(level);
      remix();
    };
    level.onchange = () => { b.volume = Number(level.value); refresh(); };
    remove.onclick = e => {
      e.stopPropagation();
      if (b.fx.length && !confirm('Delete this effects track?')) return;
      const was = !!playing; stop();
      master.buses.splice(i, 1); busView = -1;
      tracks.forEach(t => t.sends?.splice(i, 1));
      render(); if (was) run(play)();
    };
  });
  $('addbus').onclick = () => {
    busView = master.buses.push({ volume: 1, fx: [] }) - 1;
    masterView = false; unselected = false;
    if (typeof setPropsOpen === 'function') setPropsOpen(true);
    render();
  };
  if (typeof paintDb === 'function') paintDb(box);
}

// send levels for the selected track
function sendsPanel(t) {
  if (!master.buses?.length) return;
  t.sends ||= [];
  const box = $('side').appendChild(document.createElement('details'));
  box.open = true;
  box.innerHTML = summary('effect', 'Sends') + master.buses.map((b, i) => `<label>To FX ${i + 1}<input type="range" data-bus="${i}" min="0" max="1" step="0.01" value="${t.sends[i] || 0}"></label>`).join('');
  box.querySelectorAll('[data-bus]').forEach(el => el.onchange = () => { t.sends[el.dataset.bus] = Number(el.value); refresh(); });
}

function trackIsSolo(t) {
  return !!t.solo || (master.buses || []).some((b, i) => b.solo && t.sends?.[i] > 0);
}

function anyTrackSolo() {
  return tracks.some(trackIsSolo);
}

// audio graph: returns the input node of every effects track
function buildBuses(ac, made) {
  const buses = master.buses || [];
  return buses.map((b, i) => {
    b.fx.forEach(i => i.values ||= {});
    const input = ac.createGain(), level = ac.createGain(), soloGate = ac.createGain();
    // grid and original keep all 8 channels, the other modes take stereo
    const wide = b.raw || b.mode === 'grid' || b.mode === 'original';
    input.channelCount = wide ? 8 : 2; input.channelCountMode = 'explicit';
    if (wide) input.channelInterpretation = 'discrete';
    if (regionOf(b)) return input; // runs on the master instead
    level.gain.value = b.volume;
    if (b.auto?.volume?.length) (ac.jobs ||= []).push((from, when) => schedAuto(level.gain, b.auto.volume, from, when));
    const mix = () => {
      const mutedBySoloTrack = !b.solo && tracks.some(t => t.solo && t.sends?.[i] > 0);
      soloGate.gain.value = b.mute || (buses.some(x => x.solo) && !b.solo) || mutedBySoloTrack ? 0 : 1;
    };
    mix();
    (ac.busMixers ||= []).push(mix);
    buildChain(ac, b.fx, input, made).connect(level).connect(soloGate);
    if (window.routeBus) routeBus(ac, b, soloGate); else soloGate.connect(ac.fxSum);
    return input;
  });
}
