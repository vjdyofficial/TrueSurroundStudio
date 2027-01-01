// Original routing, and a 1 or 2 dot surround panner on a radar (ITU circle or SMPTE square)
const polar = deg => [Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180)];
const LAYOUTS = {
  itu: [polar(-30), polar(30), polar(0), null, polar(-150), polar(150), polar(-90), polar(90)],
  smpte: [[-1, 1], [1, 1], [0, 1], null, [-1, -1], [1, -1], [-1, 0], [1, 0]]
};
const channelsOf = t => t.channels || Math.max(1, ...t.clips.filter(c => c.file && cache.has(c.file)).map(c => cache.get(c.file).numberOfChannels));
const dotsOf = t => (t.dots === 2 ? [['x', 'y', 'src1', '1'], ['x2', 'y2', 'src2', '2']] : [['x', 'y', 'src1', 'mix']]);
function dotDefaults(t) { t.layout ||= 'itu'; t.x2 ??= 0.5; t.y2 ??= 0.87; }

gains = t => {
  if (t.mode === 'specific') return CH.map((n, i) => +(i === t.out));
  const spread = t.spread || 0, near = 1 - 0.8 * (t.far || 0);
  const w = LAYOUTS[t.layout || 'itu'].map(p => p ? 1 / ((p[0] - t.x) ** 2 + (p[1] - t.y) ** 2 + 0.05 + 4 * spread * spread) : 0);
  const size = Math.hypot(...w);
  return w.map((v, i) => i === 3 ? t.lfe : v / size * near);
};

// connects a track to the 8 channel bus and returns the live update function
function routeSurround(ac, t, source, bus) {
  const split = ac.createChannelSplitter(8);
  if (t.mode === 'original') { // channel 1 to 1 ... 8 to 8
    source.connect(split);
    for (let i = 0; i < 8; i++) split.connect(bus, i, i);
    return () => {};
  }
  dotDefaults(t);
  source.connect(split);
  const count = channelsOf(t);
  const dots = dotsOf(t).map(([x, y, key, fallback], d) => {
    let src = t[key] || fallback;
    if (src !== 'mix' && Number(src) > count) src = 'mix';
    const input = ac.createGain();
    input.channelCount = 1; input.channelCountMode = 'explicit';
    if (src === 'mix') source.connect(input); else split.connect(input, Number(src) - 1);
    const outs = CH.map((n, i) => { const g = ac.createGain(); input.connect(g).connect(bus, 0, i); return g; });
    const at = (px, py) => gains({ ...t, x: px, y: py, lfe: d ? 0 : t.lfe, csend: d ? 0 : t.csend });
    const xs = t.auto?.[x] || [], ys = t.auto?.[y] || [];
    if (xs.length || ys.length) { // automated position: schedule a curve for every speaker
      const value = (list, time, fixed) => {
        if (!list.length) return fixed;
        const n = list.findIndex(p => p.t > time);
        if (n === 0) return list[0].v;
        if (n < 0) return list[list.length - 1].v;
        const a = list[n - 1], b = list[n];
        return a.v + (b.v - a.v) * (time - a.t) / (b.t - a.t);
      };
      (ac.jobs ||= []).push((from, when) => {
        const last = Math.max(...[...xs, ...ys].map(p => p.t)), length = Math.max(0.05, last - from), steps = Math.ceil(length * 50) + 1;
        const curves = outs.map(() => new Float32Array(steps));
        for (let s = 0; s < steps; s++) {
          const time = from + length * s / (steps - 1);
          at(value(xs, time, t[x]), value(ys, time, t[y])).forEach((v, i) => curves[i][s] = v);
        }
        outs.forEach((g, i) => g.gain.setValueCurveAtTime(curves[i], when, length));
      });
      return () => {};
    }
    return () => at(t[x], t[y]).forEach((v, i) => outs[i].gain.value = v);
  });
  return () => dots.forEach(f => f());
}

const SPEAKER = 'M-6-3h4l5-4v14l-5-4h-4z';
function radar(t) {
  const pad = $('pad');
  if (!pad) return;
  dotDefaults(t);
  const pos = LAYOUTS[t.layout], S = v => 120 + v * 92, Y = v => 120 - v * 92;
  const shape = r => t.layout === 'itu' ? `<circle class="ring" cx="120" cy="120" r="${r}"/>` : `<rect class="ring" x="${120 - r}" y="${120 - r}" width="${2 * r}" height="${2 * r}"/>`;
  const dots = dotsOf(t);
  const options = v => ['mix', 1, 2, 3, 4, 5, 6, 7, 8].map(o => `<option value="${o}" ${String(o) === v ? 'selected' : ''}>${o === 'mix' ? 'Mix' : 'Channel ' + o}</option>`).join('');
  const box = document.createElement('div');
  box.id = 'pad'; box.className = 'radar';
  box.innerHTML = `<svg viewBox="0 0 240 240">${[92, 61, 31].map(shape).join('')}<path class="ring" d="M120 28V212M28 120H212"/>
    <g class="shapes"></g>
    ${pos.map((p, i) => p ? `<g class="spk" data-ch="${i}" transform="translate(${S(p[0] * 1.12)} ${Y(p[1] * 1.12)})"><path d="${SPEAKER}" transform="rotate(${Math.atan2(-p[0], p[1]) * 180 / Math.PI - 90})"/><text y="17">${CH[i]}</text></g>` : '').join('')}
    ${dots.map((d, i) => `<g class="dot" data-d="${i}"><circle r="9"/><text y="3.5">${i + 1}</text></g>`).join('')}</svg>`;
  pad.replaceWith(box);
  const controls = document.createElement('div');
  controls.innerHTML = `<label>Layout <select data-r="layout"><option value="itu">ITU (circle)</option><option value="smpte">SMPTE (square)</option></select></label>
    <label>Dots <select data-r="dots"><option value="1">1</option><option value="2">2</option></select></label>
    ${dots.map((d, i) => `<label>Dot ${i + 1} source <select data-r="${d[2]}">${options(t[d[2]] || d[3])}</select></label>`).join('')}`;
  box.before(controls);
  controls.querySelector('[data-r=layout]').value = t.layout;
  controls.querySelector('[data-r=dots]').value = t.dots || 1;
  controls.querySelectorAll('select').forEach(el => el.onchange = () => {
    t[el.dataset.r] = el.dataset.r === 'dots' ? Number(el.value) : el.value;
    panel(); refresh();
  });
  const svg = box.querySelector('svg');
  const paint = () => {
    const reach = 18 + 74 * (t.far || 0); // near / far range
    svg.querySelector('.shapes').innerHTML = (t.layout === 'itu' ? `<circle class="range" cx="120" cy="120" r="${reach}"/>` : `<rect class="range" x="${120 - reach}" y="${120 - reach}" width="${2 * reach}" height="${2 * reach}"/>`) +
      dots.map(([x, y]) => `<circle class="spread" cx="${S(t[x])}" cy="${Y(t[y])}" r="${14 + 80 * (t.spread || 0)}"/>`).join('');
    dots.forEach(([x, y], i) => svg.querySelector(`[data-d="${i}"]`).setAttribute('transform', `translate(${S(t[x])} ${Y(t[y])})`));
    const all = dots.map(([x, y]) => gains({ ...t, x: t[x], y: t[y] }));
    svg.querySelectorAll('.spk').forEach(el => el.style.opacity = 0.2 + 0.8 * Math.min(1, Math.max(...all.map(g => g[el.dataset.ch])) * 1.4));
    const hear = $('hear');
    if (hear) hear.innerHTML = CH.map((n, i) => `<span>${n} ${dB(Math.hypot(...all.map((g, d) => i === 3 && d ? 0 : g[i])))}</span>`).join('');
  };
  svg.onpointerdown = e => {
    const dot = e.target.closest('.dot'), [x, y] = dots[dot ? dot.dataset.d : 0];
    const move = m => {
      const r = svg.getBoundingClientRect(), clamp = v => Math.max(-1, Math.min(1, v));
      let px = clamp(((m.clientX - r.left) / r.width * 240 - 120) / 92), py = clamp((120 - (m.clientY - r.top) / r.height * 240) / 92);
      const len = Math.hypot(px, py);
      if (t.layout === 'itu' && len > 1) { px /= len; py /= len; }
      t[x] = px; t[y] = py;
      if (typeof upsertAutoPoint === 'function') { upsertAutoPoint(t, x, px); upsertAutoPoint(t, y, py); }
      paint(); remix();
    };
    svg.setPointerCapture(e.pointerId); move(e); svg.onpointermove = move;
    svg.onpointerup = () => svg.onpointermove = null;
  };
  box.parentElement.querySelectorAll('[data-s], [data-k=lfe]').forEach(el => el.addEventListener('input', paint));
  paint();
}
const basePanel = surroundPanel;
surroundPanel = t => { basePanel(t); radar(t); };
render();
