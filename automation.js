// Automation lanes render to canvas; point handles shape cubic interpolation.
const RANGE = { volume: [0, 1.5], pan: [-1, 1] };
const points = (t, k) => t.auto?.[k] || [];

function segmentControls(a, b) {
  const span = b.t - a.t;
  if (span <= 0) return { x1: 0, y1: a.v, x2: 1, y2: b.v };
  const out = a.out || { t: a.t + span / 3, v: a.v };
  const incoming = b.in || { t: a.t + span * 2 / 3, v: b.v };
  const x1 = Math.max(0, Math.min(1, (out.t - a.t) / span));
  const x2 = Math.max(x1, Math.min(1, (incoming.t - a.t) / span));
  return { x1, y1: out.v, x2, y2: incoming.v };
}

function evalAutoSegment(a, b, time) {
  const span = b.t - a.t;
  if (span <= 0) return b.v;
  const { x1, y1, x2, y2 } = segmentControls(a, b);
  const target = Math.max(0, Math.min(1, (time - a.t) / span));
  const cubic = (p0, p1, p2, p3, u) => {
    const v = 1 - u;
    return v ** 3 * p0 + 3 * v ** 2 * u * p1 + 3 * v * u ** 2 * p2 + u ** 3 * p3;
  };
  let low = 0, high = 1, u = target;
  for (let i = 0; i < 16; i++) {
    const x = cubic(0, x1, x2, 1, u);
    if (x < target) low = u; else high = u;
    u = (low + high) / 2;
  }
  return cubic(a.v, y1, y2, b.v, u);
}

function evalAuto(list, time, fallback) {
  if (!list || !list.length) return fallback;
  const i = list.findIndex(p => p.t > time);
  if (i === 0) return list[0].v;
  if (i === -1) return list[list.length - 1].v;
  const a = list[i - 1], b = list[i];
  return evalAutoSegment(a, b, time);
}

function schedAuto(param, list, from, when) {
  const now = evalAuto(list, from, list[0].v);
  param.setValueAtTime(now, when);
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1], b = list[i];
    if (b.t <= from) continue;
    const start = Math.max(from, a.t), duration = b.t - start;
    if (duration <= 0) continue;
    if (duration < 0.02 || typeof param.setValueCurveAtTime !== 'function') {
      param.linearRampToValueAtTime(b.v, when + b.t - from);
      continue;
    }
    const values = Float32Array.from({ length: 64 }, (_, n) =>
      evalAutoSegment(a, b, start + duration * n / 63)
    );
    param.setValueCurveAtTime(values, when + start - from, duration);
  }
}

function schedAutoReverse(param, list, from, when) {
  param.setValueAtTime(evalAuto(list, from, list[0].v), when);
  const boundaries = [...new Set([0, ...list.filter(p => p.t < from).map(p => p.t)])].sort((a, b) => b - a);
  let high = from;
  for (const low of boundaries) {
    if (low >= high) continue;
    const duration = high - low, start = when + from - high;
    if (duration < 0.02) {
      param.linearRampToValueAtTime(evalAuto(list, low, list[0].v), start + duration);
    } else {
      const values = Float32Array.from({ length: 64 }, (_, n) =>
        evalAuto(list, high - duration * n / 63, list[0].v)
      );
      for (let n = 1; n < values.length; n++) {
        param.linearRampToValueAtTime(values[n], start + duration * n / (values.length - 1));
      }
    }
    high = low;
  }
}

function autoRow(t, width, customHeight) {
  const k = t.lane, [min, max] = RANGE[k], H = customHeight || 60;
  const row = document.createElement('div');
  row.className = 'autorow';
  row.style.height = H + 'px';
  row.innerHTML = `<div class="head">${k} automation</div><div class="lane" style="width:${width}"><canvas class="automation-canvas" title="Click to add or drag a point; drag small curve handles to shape it. Right-click a point to delete it."></canvas><div class="play"></div></div>`;
  const canvas = row.querySelector('canvas'), lane = row.querySelector('.lane'), stage = $('stage');
  t.auto ||= {}; const list = t.auto[k] ||= [];
  const y = v => 5 + (max - v) / (max - min) * (H - 10);
  const paint = () => {
    const hNow = parseFloat(row.style.height) || H;
    const worldWidth = parseFloat(lane.style.width) || 6000;
    const headerWidth = row.querySelector('.head').offsetWidth;
    const viewWidth = Math.max(1, Math.min(stage.clientWidth - headerWidth, worldWidth));
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = `${viewWidth}px`;
    canvas.style.height = `${hNow}px`;
    if (canvas.width !== Math.ceil(viewWidth * dpr) || canvas.height !== Math.ceil(hNow * dpr)) {
      canvas.width = Math.ceil(viewWidth * dpr);
      canvas.height = Math.ceil(hNow * dpr);
    }
    const ctx = canvas.getContext('2d');
    const colors = getComputedStyle(document.documentElement);
    const accent = colors.getPropertyValue('--accent').trim() || '#789';
    const grid = colors.getPropertyValue('--line').trim() || '#555';
    const panel = colors.getPropertyValue('--panel').trim() || '#333';
    const scrollLeft = stage.scrollLeft;
    const yAt = v => 5 + (max - v) / (max - min) * (hNow - 10);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewWidth, hNow);
    if (!list.length) return;

    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-scrollLeft, yAt(list[0].v));
    ctx.lineTo(list[0].t * PX - scrollLeft, yAt(list[0].v));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      const span = b.t - a.t;
      if (span <= 0) {
        ctx.lineTo(b.t * PX - scrollLeft, yAt(b.v));
        continue;
      }
      const c = segmentControls(a, b);
      ctx.bezierCurveTo(
        (a.t + span * c.x1) * PX - scrollLeft, yAt(c.y1),
        (a.t + span * c.x2) * PX - scrollLeft, yAt(c.y2),
        b.t * PX - scrollLeft, yAt(b.v)
      );
    }
    ctx.lineTo(worldWidth - scrollLeft, yAt(list.at(-1).v));
    ctx.stroke();

    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = grid;
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], span = b.t - a.t;
      if (span <= 0) continue;
      const c = segmentControls(a, b);
      const out = { t: a.t + span * c.x1, v: c.y1 };
      const incoming = { t: a.t + span * c.x2, v: c.y2 };
      ctx.beginPath();
      ctx.moveTo(a.t * PX - scrollLeft, yAt(a.v));
      ctx.lineTo(out.t * PX - scrollLeft, yAt(out.v));
      ctx.moveTo(b.t * PX - scrollLeft, yAt(b.v));
      ctx.lineTo(incoming.t * PX - scrollLeft, yAt(incoming.v));
      ctx.stroke();
    }
    ctx.setLineDash([]);

    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], span = b.t - a.t;
      if (span <= 0) continue;
      const c = segmentControls(a, b);
      for (const point of [
        { t: a.t + span * c.x1, v: c.y1 },
        { t: a.t + span * c.x2, v: c.y2 }
      ]) {
        ctx.beginPath();
        ctx.arc(point.t * PX - scrollLeft, yAt(point.v), 3.5, 0, Math.PI * 2);
        ctx.fillStyle = panel;
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    ctx.fillStyle = accent;
    for (const point of list) {
      ctx.beginPath();
      ctx.arc(point.t * PX - scrollLeft, yAt(point.v), 5, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  row._paint = paint;
  row._autoOwner = t;
  row._autoKey = k;
  const read = (e, snapTimeValue = true) => {
    const rect = canvas.getBoundingClientRect();
    const hNow = rect.height || H;
    const time = Math.max(0, (e.clientX - rect.left + stage.scrollLeft) / PX);
    return {
      t: snapTimeValue ? snapTime(time) : time,
      v: Math.max(min, Math.min(max, max - (e.clientY - rect.top - 5) / Math.max(1, hNow - 10) * (max - min)))
    };
  };
  const hitPoint = e => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, yAt = e.clientY - rect.top;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      if (Math.hypot(x - (p.t * PX - stage.scrollLeft), yAt - y(p.v)) <= 9) return p;
    }
    return null;
  };
  const hitHandle = e => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, yAt = e.clientY - rect.top;
    for (let i = list.length - 1; i > 0; i--) {
      const a = list[i - 1], b = list[i], span = b.t - a.t;
      if (span <= 0) continue;
      const controls = segmentControls(a, b);
      const out = { t: a.t + span * controls.x1, v: controls.y1 };
      const incoming = { t: a.t + span * controls.x2, v: controls.y2 };
      if (Math.hypot(x - (out.t * PX - stage.scrollLeft), yAt - y(out.v)) <= 8) {
        return { side: 'out', point: a, other: b, value: a.out || out };
      }
      if (Math.hypot(x - (incoming.t * PX - stage.scrollLeft), yAt - y(incoming.v)) <= 8) {
        return { side: 'in', point: b, other: a, value: b.in || incoming };
      }
    }
    return null;
  };
  canvas.onpointerdown = e => {
    if (e.button !== 0) return;
    const curveHandle = hitHandle(e);
    if (curveHandle) {
      const { side, point, other } = curveHandle;
      const span = Math.abs(point.t - other.t);
      const defaultHandle = side === 'out'
        ? { t: point.t + span / 3, v: point.v }
        : { t: point.t - span / 3, v: point.v };
      const handle = curveHandle.value || defaultHandle;
      if (side === 'out') point.out = handle;
      else point.in = handle;
      canvas.setPointerCapture(e.pointerId);
      canvas.onpointermove = m => {
        const at = read(m, false);
        const start = side === 'out' ? point : other;
        const end = side === 'out' ? other : point;
        const segment = end.t - start.t;
        const minT = side === 'out'
          ? start.t
          : (start.out?.t ?? start.t + segment / 3);
        const maxT = side === 'out'
          ? (end.in?.t ?? start.t + segment * 2 / 3)
          : end.t;
        handle.t = Math.max(minT, Math.min(maxT, at.t));
        handle.v = at.v;
        paint();
        if (typeof syncAutoSliders === 'function') syncAutoSliders();
      };
      const finishHandleDrag = () => {
        canvas.onpointermove = null;
        canvas.onpointerup = null;
        canvas.onpointercancel = null;
        refresh();
      };
      canvas.onpointerup = finishHandleDrag;
      canvas.onpointercancel = finishHandleDrag;
      return;
    }

    let p = hitPoint(e);
    if (e.shiftKey) {
      if (p) form('Automation point', [['t', 'Time (s)', 'number', +p.t.toFixed(3)], ['v', `Value (${min} to ${max})`, 'number', +p.v.toFixed(3)]]).then(r => {
        if (!r) return;
        const nextT = Math.max(0, Number(r.t) || 0);
        const nextV = Math.max(min, Math.min(max, Number(r.v) || 0));
        const dt = nextT - p.t, dv = nextV - p.v;
        p.t = nextT; p.v = nextV;
        for (const handle of [p.in, p.out]) if (handle) { handle.t += dt; handle.v += dv; }
        list.sort((a, b) => a.t - b.t); paint(); if (typeof syncAutoSliders === 'function') syncAutoSliders(); refresh();
      });
      return;
    }
    if (!p) {
      p = read(e);
      const next = list.findIndex(existing => existing.t >= p.t);
      if (next > 0) delete list[next - 1].out;
      else if (next < 0 && list.length) delete list.at(-1).out;
      if (next >= 0) delete list[next].in;
      list.push(p);
      list.sort((a, b) => a.t - b.t);
    }
    let lastT = p.t, lastV = p.v;
    canvas.setPointerCapture(e.pointerId); paint();
    if (typeof syncAutoSliders === 'function') syncAutoSliders();
    canvas.onpointermove = m => {
      const next = read(m), dt = next.t - lastT, dv = next.v - lastV;
      Object.assign(p, next);
      for (const handle of [p.in, p.out]) if (handle) { handle.t += dt; handle.v += dv; }
      lastT = p.t; lastV = p.v;
      list.sort((a, b) => a.t - b.t); paint();
      if (typeof syncAutoSliders === 'function') syncAutoSliders();
    };
    const finishDrag = () => {
      canvas.onpointermove = null;
      canvas.onpointerup = null;
      canvas.onpointercancel = null;
      refresh();
    };
    canvas.onpointerup = finishDrag;
    canvas.onpointercancel = finishDrag;
  };
  canvas.oncontextmenu = e => {
    e.preventDefault();
    const p = hitPoint(e);
    if (!p) return;
    const i = list.indexOf(p);
    if (i > 0) delete list[i - 1].out;
    if (i + 1 < list.length) delete list[i + 1].in;
    list.splice(i, 1);
    paint(); if (typeof syncAutoSliders === 'function') syncAutoSliders(); refresh();
  };
  paint();
  return row;
}

function repaintAutomationRows() {
  document.querySelectorAll('#stage .lanerow').forEach(row => row._paint?.());
}
document.getElementById('stage').addEventListener('scroll', repaintAutomationRows, { passive: true });
window.addEventListener('resize', repaintAutomationRows);
