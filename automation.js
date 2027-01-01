// volume and pan automation: t.auto = { volume: [{t, v}], pan: [{t, v}] }
const RANGE = { volume: [0, 1.5], pan: [-1, 1] };
const points = (t, k) => t.auto?.[k] || [];

function evalAuto(list, time, fallback) {
  if (!list || !list.length) return fallback;
  const i = list.findIndex(p => p.t > time);
  if (i === 0) return list[0].v;
  if (i === -1) return list[list.length - 1].v;
  const a = list[i - 1], b = list[i];
  const span = b.t - a.t;
  return span > 0 ? a.v + (b.v - a.v) * (time - a.t) / span : b.v;
}

function schedAuto(param, list, from, when) {
  const now = evalAuto(list, from, list[0].v);
  param.setValueAtTime(now, when);
  for (const p of list) if (p.t > from) param.linearRampToValueAtTime(p.v, when + p.t - from);
}

function autoRow(t, width, customHeight) {
  const k = t.lane, [min, max] = RANGE[k], H = customHeight || 60;
  const row = document.createElement('div');
  row.className = 'autorow';
  row.style.height = H + 'px';
  row.innerHTML = `<div class="head">${k === 'volume' ? 'Volume' : 'Pan'} automation</div><div class="lane" style="width:${width}"><svg width="100%" height="${H}"></svg><div class="play"></div></div>`;
  const svg = row.querySelector('svg');
  t.auto ||= {}; const list = t.auto[k] ||= [];
  const y = v => 5 + (max - v) / (max - min) * (H - 10);
  const paint = () => {
    const hNow = parseFloat(row.style.height) || H;
    svg.setAttribute('height', hNow);
    const yNow = v => 5 + (max - v) / (max - min) * (hNow - 10);
    const wNum = parseFloat(width) || 6000;
    const line = list.length ? [[0, list[0].v], ...list.map(p => [p.t * PX, p.v]), [wNum, list.at(-1).v]] : [];
    svg.innerHTML = `<polyline points="${line.map(([x, v]) => x + ',' + yNow(v)).join(' ')}"/>` +
      list.map((p, i) => `<circle data-i="${i}" cx="${p.t * PX}" cy="${yNow(p.v)}" r="5"><title>${p.v.toFixed(2)}</title></circle>`).join('');
  };
  row._paint = paint;
  row._autoOwner = t;
  row._autoKey = k;
  const read = e => {
    const r = svg.getBoundingClientRect();
    const hNow = r.height || H;
    return { t: snapTime((e.clientX - r.left) / PX), v: Math.max(min, Math.min(max, max - (e.clientY - r.top - 5) / Math.max(1, hNow - 10) * (max - min))) };
  };
  svg.onpointerdown = e => {
    if (e.button !== 0) return;
    let p = list[e.target.dataset.i];
    if (e.shiftKey) {
      // shift-click a point to type its time and value
      if (p) form('Automation point', [['t', 'Time (s)', 'number', +p.t.toFixed(3)], ['v', `Value (${min} to ${max})`, 'number', +p.v.toFixed(3)]]).then(r => {
        if (!r) return;
        p.t = Math.max(0, Number(r.t) || 0); p.v = Math.max(min, Math.min(max, Number(r.v) || 0));
        list.sort((a, b) => a.t - b.t); paint(); if (typeof syncAutoSliders === 'function') syncAutoSliders(); refresh();
      });
      return;
    }
    if (!p) { p = read(e); list.push(p); list.sort((a, b) => a.t - b.t); }
    svg.setPointerCapture(e.pointerId); paint();
    if (typeof syncAutoSliders === 'function') syncAutoSliders();
    svg.onpointermove = m => {
      Object.assign(p, read(m)); list.sort((a, b) => a.t - b.t); paint();
      if (typeof syncAutoSliders === 'function') syncAutoSliders();
    };
    svg.onpointerup = () => { svg.onpointermove = null; refresh(); };
  };
  // right click removes a point
  svg.oncontextmenu = e => {
    e.preventDefault();
    const i = e.target.dataset.i;
    if (i !== undefined) { list.splice(i, 1); paint(); if (typeof syncAutoSliders === 'function') syncAutoSliders(); refresh(); }
  };
  paint();
  return row;
}
