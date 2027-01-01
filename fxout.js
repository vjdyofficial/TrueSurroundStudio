// output settings for effects tracks, and deselecting by clicking outside the tracks
// an effects track routes like an audio track: same modes, same settings
function busDefaults(b) {
  if (!b.mode) { // carry over the older Output choice
    const o = b.out || 'p0';
    b.mode = o[0] === 'c' ? 'specific' : /^p[1-3]$/.test(o) ? 'pair' : 'pan';
    if (b.mode === 'pair') b.pair = Number(o[1]);
    if (b.mode === 'specific') b.out = Number(o.slice(1));
  }
  b.clips ||= []; b.channels = 2;
  b.pan ??= 0; b.x ??= 0; b.y ??= 1; b.lfe ??= 0; b.pair ??= 0;
  if (typeof b.out !== 'number') b.out = 0;
}

// called by buildBuses()
function routeBus(ac, b, source) {
  busDefaults(b);
  const merge = ac.createChannelMerger(8);
  merge.connect(ac.fxSum);
  if (b.mode === 'grid') {
    const split = ac.createChannelSplitter(8);
    source.connect(split);
    for (const [from, to] of b.map || []) split.connect(merge, from, to);
  } else if (b.mode === 'surround' || b.mode === 'original') {
    const apply = routeSurround(ac, b, source, merge);
    apply(); (ac.busMixers ||= []).push(apply);
  } else if (b.mode === 'specific') {
    const mono = ac.createGain();
    mono.channelCount = 1; mono.channelCountMode = 'explicit';
    source.connect(mono).connect(merge, 0, b.out);
  } else {
    const split = ac.createChannelSplitter(2), first = b.mode === 'pair' ? PAIRS[b.pair][0] : 0;
    if (b.mode === 'pan') {
      const pan = ac.createStereoPanner();
      pan.pan.value = b.pan;
      source.connect(pan).connect(split);
      (ac.busMixers ||= []).push(() => pan.pan.value = b.pan);
    } else source.connect(split);
    split.connect(merge, 0, first); split.connect(merge, 1, first + 1);
  }
}

function busPanel(b) {
  if (!propsOpen) return;
  busDefaults(b);
  const select = (id, label, list, value) => `<label>${label} <select id="${id}">${list.map(([v, n]) => `<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
  const slider = (id, label, min, max, value, extra = '') => `<label>${label}<input type="range" id="${id}" ${extra} min="${min}" max="${max}" step="0.01" value="${value}"></label>`;
  $('side').innerHTML = `<details open id="busout">${summary('output', `Output, FX ${busView + 1}`)}${slider('bvol', 'Volume', 0, 1.5, b.volume, 'data-k="volume"')}
    ${regionOf(b) ? '<p>This effects track is on the master, so it keeps the master routing.</p>' :
      select('bmode', 'Routing', [['pan', 'Stereo pan'], ['surround', 'Surround panner'], ['pair', '2 channels to a pair'], ['specific', 'Specific channel'], ['original', 'Original (1 to 1)'], ['grid', 'Channel grid']], b.mode) +
      (b.mode === 'grid' ? '<button id="bgrid">Edit channel grid</button>' : '') +
      (b.mode === 'pan' ? slider('bpan', 'Pan', -1, 1, b.pan) : '') +
      (b.mode === 'pair' ? select('bpair', 'Pair', PAIRS.map((p, i) => [i, p[1]]), b.pair) : '') +
      (b.mode === 'specific' ? select('bch', 'Channel', CH.map((n, i) => [i, n]), b.out) : '') +
      (b.mode === 'surround' ? '<div id="pad"></div>' + slider('blfe', 'LFE send', 0, 1, b.lfe, 'data-k="lfe"') : '')}</details>`;
  inputList(b);
  on0('bgrid', () => { b.name ||= 'FX ' + (busView + 1); b.map ||= [[0, 0], [1, 1]]; routingDialog(b); });
  const on = (id, event, set) => { const el = $(id); if (el) el['on' + event] = () => set(el.value); };
  on('bvol', 'input', v => {
    b.volume = Number(v);
    if (typeof upsertAutoPoint === 'function') upsertAutoPoint(b, 'volume', b.volume);
    if (typeof syncBusRowSlider === 'function') syncBusRowSlider(busView);
    if (typeof syncSliderDb === 'function') syncSliderDb($('bvol'));
    remix();
  });
  on('bvol', 'change', v => { b.volume = Number(v); refresh(); });
  on('bmode', 'change', v => { b.mode = v; panel(); refresh(); });
  on('bpan', 'input', v => { b.pan = Number(v); remix(); });
  on('bpair', 'change', v => { b.pair = Number(v); refresh(); });
  on('bch', 'change', v => { b.out = Number(v); refresh(); });
  on('blfe', 'input', v => { b.lfe = Number(v); remix(); });
  if (typeof paintDb === 'function') paintDb($('side'));
  if (b.mode === 'surround' && !regionOf(b)) surroundPanel(b); // full radar, X/Y, center, height, near/far, spread
}
const on0 = (id, action) => { const el = $(id); if (el) el.onclick = action; };

// which tracks feed this effects track; its output goes to the master by itself
function inputList(b) {
  const i = busView, box = $('busout').appendChild(document.createElement('div'));
  box.innerHTML = '<h4>Input connections</h4>' + (regionOf(b) ? '<p>Takes the whole master mix.</p>' : tracks.map((t, n) =>
    `<div class="field"><span></span><label>In <input type="checkbox" class="switch" data-in="${n}" ${t.sends?.[i] ? 'checked' : ''}></label><label title="Mute the track's main output">Insert <input type="checkbox" class="switch" data-ins="${n}" ${t.directOff ? 'checked' : ''}></label></div>`).join(''));
  box.querySelectorAll('.field span').forEach((s, n) => s.textContent = tracks[n].name || `Track ${n + 1}`);
  box.querySelectorAll('input').forEach(el => el.onchange = () => {
    if (el.dataset.in !== undefined) { const t = tracks[el.dataset.in]; (t.sends ||= [])[i] = el.checked ? 1 : 0; }
    else tracks[el.dataset.ins].directOff = el.checked;
    refresh();
  });
}

// old Connection Racks become effects tracks with a channel grid
function migrateRacks() {
  if (!master.racks?.length) return;
  master.buses ||= [];
  for (const r of master.racks) {
    const i = master.buses.push({ volume: r.level, fx: [], mode: 'grid', map: r.map, name: r.name }) - 1;
    tracks.forEach(t => { if (t.links?.includes(r.id)) (t.sends ||= [])[i] = 1; });
  }
  tracks.forEach(t => delete t.links);
  delete master.racks;
}
const renderBeforeRacks = render;
render = () => { migrateRacks(); renderBeforeRacks(); };
const trackPanel = panel;
panel = () => {
  if (!propsOpen) return;
  trackPanel();
  if (busView >= 0 && master.buses?.[busView]) busPanel(master.buses[busView]);
};

let unselected = false;
function showSelection() {
  if (!propsOpen) return;
  if (busView >= 0 && master.buses?.[busView]) return busPanel(master.buses[busView]);
  if (!unselected) return;
  document.querySelectorAll('.track').forEach((row, i) => {
    row.classList.remove('cur');
    row.querySelector('.head').style.boxShadow = `inset 3px 0 ${tracks[i].color || '#34495e'}`;
  });
  $('side').innerHTML = '<p id="nothing">Nothing to inspect</p>';
}

const baseRack = rack;
rack = () => {
  const hadBus = !!$('busout');
  baseRack();
  if (hadBus && busView < 0) panel();
  showSelection();
};
$('stage').addEventListener('pointerdown', e => {
  if (e.target.closest('.track')) unselected = false;
  else if (e.target === $('stage') && e.offsetX < $('stage').clientWidth) {
    unselected = true; busView = -1; masterView = false;
    picked.clear(); sel = null; paintSelection(); showSelection();
  }
}, true);
render();
