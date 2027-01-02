// Reusable automation clips. Same id = shared shape. Clips compile into t.auto (used by playback/export).
(() => {
  const DEF = { volume: ['Volume', 0, 1.5], pan: ['Pan', -1, 1], x: ['Dot 1 X', -1, 1], y: ['Dot 1 Y', -1, 1], x2: ['Dot 2 X', -1, 1], y2: ['Dot 2 Y', -1, 1] };
  const all = () => tracks.flatMap(t => t.autoClips || []);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const isFx = k => k.startsWith('fx:');
  const fxOf = (t, k) => { const [, id, p] = k.split(':'), item = (t.fx || []).find(i => i.autoId === id); return { item, p, d: item && FX[item.type][2].find(d => d[0] === p) }; };
  const def = (t, k) => { if (!isFx(k)) return DEF[k]; const { item, d } = fxOf(t, k); return d ? [`${effectName(item.type)} ${d[1]}`, d[2], d[3]] : ['Removed effect', 0, 1]; };
  const baseOf = (t, k) => { if (k === 'volume') return t.volume ?? 1; if (k === 'pan') return t.pan ?? 0; if (!isFx(k)) return 0; const { item, p, d } = fxOf(t, k); return item?.values?.[p] ?? d?.[4] ?? 0; };
  const valueAt = (t, k, time) => { const c = (t.autoClips || []).filter(c => c.key === k).sort((a, b) => a.start - b.start).find(c => time >= c.start && time <= c.start + c.dur); return c ? evalAuto(c.points, time - c.start, 0) : baseOf(t, k); };

  function compile(t) {
    for (const k of new Set([...(t.clipKeys || []), ...(t.autoClips || []).map(c => c.key)])) {
      if (isFx(k)) continue;
      const base = baseOf(t, k);
      const out = []; let end = 0;
      for (const c of (t.autoClips || []).filter(c => c.key === k).sort((a, b) => a.start - b.start)) {
        const s = Math.max(c.start, end), e = c.start + c.dur;
        if (e <= s) continue; // fully covered by an earlier clip
        if (s > end + .002) out.push({ t: end, v: base }, { t: s - .001, v: base });
        const n = Math.max(2, Math.ceil((e - s) * 40));
        for (let i = 0; i < n; i++) { const at = s + (e - s) * i / (n - 1); out.push({ t: at, v: evalAuto(c.points, at - c.start, base) }); }
        for (const p of c.points) { const at = c.start + p.t; if (at > s && at < e) out.push({ t: at - .001, v: evalAuto(c.points, p.t - .001, base) }, { t: at, v: p.v }); }
        out.sort((a, b) => a.t - b.t);
        end = e + .001;
      }
      if (out.length) out.push({ t: end, v: base });
      (t.auto ||= {})[k] = out;
    }
    t.clipKeys = [...new Set((t.autoClips || []).map(c => c.key))];
  }
  function update() { const was = !!playing; stop(); tracks.forEach(compile); render(); if (was) play(); }

  function add(t, key, src) {
    const [label, min, max] = def(t, key), v = baseOf(t, key);
    const c = src ? { ...structuredClone(src), start: head } : { id: uid(), key, name: label, start: head, dur: 4, points: [{ t: 0, v: clamp(v, min, max), type: 'linear' }, { t: 4, v: clamp(v, min, max) }] };
    (t.autoClips ||= []).push(c); update(); if (!src) editor(t, c);
  }
  // Old lane data (saved projects, MIDI/surround writes) becomes clips; lanes are never shown on tracks.
  function migrate(t) {
    for (const [key, list] of Object.entries(t.auto || {})) {
      if (!list?.length || !DEF[key] || t.clipKeys?.includes(key) || (t.autoClips || []).some(c => c.key === key)) continue;
      const start = list[0].t, dur = Math.max(.5, list.at(-1).t - start), move = p => p && { t: p.t - start, v: p.v };
      (t.autoClips ||= []).push({ id: uid(), key, name: DEF[key][0], start, dur, points: list.map(p => ({ ...move(p), in: move(p.in), out: move(p.out), type: 'curve' })) });
    }
    t.lane = ''; t.showAuto = false; t.autoLanes = [];
  }

  function editor(t, c) {
    document.getElementById('aclipwin')?.remove();
    const [label, min, max] = def(t, c.key), w = document.createElement('div');
    w.id = 'aclipwin';
    w.style.cssText = 'position:fixed;left:80px;top:80px;width:520px;z-index:9999;background:var(--panel,#333);border:1px solid var(--line,#555);border-radius:8px;padding:10px;box-shadow:0 8px 30px #0008';
    w.innerHTML = `<div class="bar" style="cursor:move;display:flex;justify-content:space-between"><b></b><button class="x">×</button></div>
<p>Name <input class="n" size="12"> Start <input class="s" type="number" step="0.1" min="0" style="width:70px"> Length <input class="d" type="number" step="0.1" min="0.1" style="width:70px"></p>
<canvas width="500" height="200" style="width:500px;height:200px;touch-action:none;border:1px solid var(--line,#555)"></canvas>
<p><small>Click to add, drag to move, right-click to delete a point. ${label}: ${min} to ${max}.</small></p>
<p>Shape after selected point <select class="k"><option value="linear">Linear</option><option value="curve">Curve (bezier)</option><option value="step">Step</option></select></p>
<button class="u">Make unique</button> <button class="r">Remove clip</button>`;
    document.body.appendChild(w);
    const q = s => w.querySelector(s), cv = q('canvas'), g = cv.getContext('2d');
    q('b').textContent = `${label} automation clip`;
    q('.n').value = c.name; q('.s').value = +c.start.toFixed(3); q('.d').value = +c.dur.toFixed(3);
    const Y = v => 5 + (max - v) / (max - min) * 190;
    let cur_ = c.points[0];
    const X = time => time / c.dur * 500;
    const handles = () => c.points.flatMap((a, i) => { const b = c.points[i + 1]; return b && a.type === 'curve' ? [[a, a.out], [b, b.in]].filter(h => h[1]) : []; });
    const shape = () => c.points.forEach((a, i) => { const b = c.points[i + 1]; if (b && a.type === 'curve') { a.out ||= { t: a.t + (b.t - a.t) / 3, v: a.v }; b.in ||= { t: b.t - (b.t - a.t) / 3, v: b.v }; } });
    shape();
    const paint = () => {
      q('.k').value = cur_.type || 'curve';
      g.clearRect(0, 0, 500, 200); g.strokeStyle = g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#7af'; g.beginPath();
      for (let x = 0; x <= 500; x++) g.lineTo(x, Y(evalAuto(c.points, x / 500 * c.dur, 0)));
      g.stroke();
      for (const p of c.points) { const r = p === cur_ ? 6 : 4; g.fillRect(X(p.t) - r, Y(p.v) - r, r * 2, r * 2); }
      for (const [p, h] of handles()) { g.beginPath(); g.moveTo(X(p.t), Y(p.v)); g.lineTo(X(h.t), Y(h.v)); g.stroke(); g.beginPath(); g.arc(X(h.t), Y(h.v), 4, 0, 7); g.stroke(); }
    };
    const share = () => { for (const o of all()) if (o.id === c.id) Object.assign(o, { name: c.name, dur: c.dur, points: structuredClone(o === c ? c.points : c.points) }); update(); paint(); };
    q('.n').onchange = e => { c.name = e.target.value; share(); };
    q('.s').onchange = e => { c.start = Math.max(0, +e.target.value || 0); update(); };
    q('.d').onchange = e => { const d = Math.max(.1, +e.target.value || c.dur); c.points.forEach(p => { for (const h of [p, p.in, p.out]) if (h) h.t *= d / c.dur; }); c.dur = d; share(); };
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const near = m => c.points.find(p => Math.hypot(X(p.t) - m.x, Y(p.v) - m.y) < 9);
    const val = m => ({ t: clamp(m.x / 500, 0, 1) * c.dur, v: clamp(max - (m.y - 5) / 190 * (max - min), min, max) });
    cv.onpointerdown = e => {
      if (e.button) return;
      const m0 = pos(e), hit = handles().find(([, h]) => Math.hypot(X(h.t) - m0.x, Y(h.v) - m0.y) < 9);
      let p = near(m0);
      if (!hit && !p) { p = { ...val(m0), type: 'linear' }; c.points.push(p); c.points.sort((a, b) => a.t - b.t); }
      if (!hit) cur_ = p;
      cv.setPointerCapture(e.pointerId);
      cv.onpointermove = m => {
        const v = val(pos(m));
        if (hit) Object.assign(hit[1], v);
        else { const dt = v.t - p.t, dv = v.v - p.v; for (const h of [p.in, p.out]) if (h) { h.t += dt; h.v = clamp(h.v + dv, min, max); } Object.assign(p, v); c.points.sort((a, b) => a.t - b.t); }
        paint();
      };
      cv.onpointerup = () => { cv.onpointermove = cv.onpointerup = null; shape(); share(); };
      paint();
    };
    q('.k').onchange = e => { cur_.type = e.target.value; shape(); share(); };
    cv.oncontextmenu = e => { e.preventDefault(); const p = near(pos(e)); if (p && c.points.length > 1) { c.points.splice(c.points.indexOf(p), 1); cur_ = c.points[0]; share(); } };
    q('.x').onclick = () => w.remove();
    q('.u').onclick = () => { c.id = uid(); c.name += ' copy'; q('.n').value = c.name; update(); };
    q('.r').onclick = () => { t.autoClips.splice(t.autoClips.indexOf(c), 1); w.remove(); update(); };
    q('.bar').onpointerdown = e => {
      if (e.target.tagName === 'BUTTON') return;
      const dx = e.clientX - w.offsetLeft, dy = e.clientY - w.offsetTop, bar = q('.bar'); bar.setPointerCapture(e.pointerId);
      bar.onpointermove = m => { w.style.left = m.clientX - dx + 'px'; w.style.top = m.clientY - dy + 'px'; };
      bar.onpointerup = () => bar.onpointermove = null;
    };
    paint();
  }

  function menu(e, t) {
    e.stopPropagation();
    for (const i of t.fx || []) i.autoId ||= uid();
    const keys = [...lanesOf(t), ...(t.fx || []).flatMap(i => FX[i.type][2].filter(d => d[5] !== 'shape' && typeof d[2] === 'number').map(d => `fx:${i.autoId}:${d[0]}`))], unique = [...new Map(all().filter(c => keys.includes(c.key)).map(c => [c.id, c])).values()];
    popMenu(e.clientX, e.clientY, [
      ...keys.map(k => [`New ${def(t, k)[0]} clip at playhead`, () => add(t, k)]),
      ...unique.map(c => [`Reuse "${c.name}" (${def(t, c.key)[0]})`, () => add(t, c.key, c)])]);
  }

  function decorate() {
    [...document.querySelectorAll('#stage .track')].slice(0, tracks.length).forEach((row, i) => {
      const t = tracks[i], head_ = row.querySelector('.head'), lane = row.querySelector('.lane');
      if (!head_ || !lane) return;
      // The track head's own automation button (audio, MIDI and instrument tracks) opens the clip menu.
      const btn = row.querySelectorAll('.msa button')[2] || head_.appendChild(document.createElement('button'));
      if (!btn.innerHTML) btn.textContent = 'A';
      btn.title = 'Automation clips'; btn.classList.toggle('on', !!t.autoClips?.length); btn.onclick = e => menu(e, t);
      for (const c of t.autoClips || []) {
        const el = lane.appendChild(document.createElement('div'));
        el.textContent = '◇ ' + c.name;
        el.style.cssText = `position:absolute;bottom:${[...new Set(t.autoClips.map(c => c.key))].indexOf(c.key) * 15}px;height:14px;left:${c.start * PX}px;width:${c.dur * PX}px;background:#000a;color:#fff;font-size:10px;overflow:hidden;cursor:grab;z-index:5;touch-action:none;border:1px solid var(--accent,#7af)`;
        el.onpointerdown = e => {
          e.stopPropagation(); if (e.button) return;
          const x = e.clientX, from = c.start; let moved = false; el.setPointerCapture(e.pointerId);
          el.onpointermove = m => { if (Math.abs(m.clientX - x) > 3) moved = true; if (moved) { c.start = Math.max(0, snapTime(from + (m.clientX - x) / PX)); el.style.left = c.start * PX + 'px'; } };
          el.onpointerup = () => { el.onpointermove = el.onpointerup = null; moved ? update() : editor(t, c); };
        };
      }
    });
  }
  // Effects take values through setParam, so drive them by time: a timer live, suspend points on export.
  const drive = (made, time) => { for (const t of tracks) for (const k of new Set((t.autoClips || []).map(c => c.key).filter(isFx))) { const { item, p } = fxOf(t, k), live = item && made.get(item); if (live) setParam(live.fx, p, valueAt(t, k, time)); } };
  const baseSchedule = schedule;
  schedule = async (ac, from, stereo, live) => {
    const r = await baseSchedule(ac, from, stereo, live);
    if (!all().some(c => isFx(c.key))) return r;
    if (live) {
      drive(r.made, from);
      const id = setInterval(() => { const dt = Math.max(0, ac.currentTime - r.when); drive(r.made, reversePlayback ? from - dt : from + dt); }, 30);
      r.cleanups.push(() => clearInterval(id));
    } else {
      drive(r.made, from);
      for (let s = .02; s < ac.length / ac.sampleRate; s += .02) ac.suspend(s).then(() => { drive(r.made, from + s); ac.resume(); });
    }
    return r;
  };
  const base = render;
  render = () => { tracks.forEach(t => { migrate(t); compile(t); }); base(); decorate(); };
  // Other entry points to the old lanes now lead to clips. FX buses and master keep their lanes.
  const oldAdd = addAutomationLane;
  addAutomationLane = o => tracks.includes(o) ? menu({ clientX: 220, clientY: 160, stopPropagation() {} }, o) : oldAdd(o);
  if (typeof upsertAutoPoint === 'function') { const oldUpsert = upsertAutoPoint; upsertAutoPoint = (o, ...a) => tracks.includes(o) ? undefined : oldUpsert(o, ...a); }
  render();
})();
