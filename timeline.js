// Label, Effects and Master rows under the audio tracks
const labels = () => master.labels ||= [];
// region an effects track covers on the master: null = send only
function regionOf(b) {
  if (!b.link || b.link === 'send') return null;
  if (b.link === 'master') return [0, Infinity];
  const l = labels().find(l => l.id === b.link);
  return l ? [l.start, l.end] : [0, Infinity];
}
// adjustment layer: the mix passes through the effects only inside the region
function adjust(ac, node, bus, made) {
  const [start, end] = regionOf(bus), dry = ac.createGain(), gate = ac.createGain(), level = ac.createGain(), out = ac.createGain();
  for (const n of [dry, gate, level, out]) { n.channelCount = 8; n.channelCountMode = 'explicit'; n.channelInterpretation = 'discrete'; }
  bus.fx.forEach(i => i.values ||= {});
  node.connect(dry).connect(out);
  node.connect(gate);
  buildChain(ac, bus.fx, gate, made).connect(level).connect(out);
  level.gain.value = bus.volume;
  (ac.jobs ||= []).push((from, when) => {
    const inside = from >= start && from < end;
    dry.gain.setValueAtTime(inside ? 0 : 1, when); gate.gain.setValueAtTime(inside ? 1 : 0, when);
    for (const [time, on] of [[start, 1], [end, 0]]) if (time > from && time < Infinity) {
      dry.gain.setValueAtTime(1 - on, when + time - from); gate.gain.setValueAtTime(on, when + time - from);
    }
  });
  return out;
}

function form(title, fields) {
  const d = document.body.appendChild(document.createElement('dialog'));
  d.innerHTML = `<form method="dialog"><h4>${title}</h4>${fields.map(([k, label, type]) => `<label>${label} <input name="${k}" type="${type}" step="any"></label>`).join('')}<button value="ok">OK</button> <button value="">Cancel</button></form>`;
  const inputs = [...d.querySelectorAll('input')];
  inputs.forEach((el, i) => {
    if (el.type === 'checkbox') el.checked = !!fields[i][3];
    else el.value = fields[i][3];
  });
  d.showModal();
  return new Promise(done => d.onclose = () => {
    done(d.returnValue === 'ok' ? Object.fromEntries(inputs.map(el => [el.name, el.type === 'checkbox' ? el.checked : el.value])) : null);
    d.remove();
  });
}

function row(head, width, height) {
  const el = $('stage').appendChild(document.createElement('div'));
  el.className = 'autorow'; el.style.height = height + 'px';
  el.innerHTML = `<div class="head">${head}</div><div class="lane" style="width:${width}"><div class="play"></div></div>`;
  return el;
}

function populateLabels(lane) {
  lane.querySelectorAll('.label').forEach(el => el.remove());
  for (const l of labels()) {
    const el = lane.appendChild(document.createElement('div'));
    el.className = 'label'; el.textContent = l.name;
    el.style.cssText = `left:${l.start * PX}px;width:${(l.end - l.start) * PX}px`;
    el.title = 'Drag to move, drag the right edge to resize, double-click to rename, right-click to delete';
    el.onpointerdown = e => {
      if (e.button !== 0) return;
      const resize = e.offsetX > el.offsetWidth - 8, x = e.clientX, { start, end } = l;
      let moved = false;
      el.setPointerCapture(e.pointerId);
      el.onpointermove = m => {
        const d = (m.clientX - x) / PX; moved = true;
        if (resize) l.end = Math.max(start + 0.1, snapTime(end + d));
        else { l.start = snapTime(start + d); l.end = l.start + end - start; }
        el.style.left = l.start * PX + 'px'; el.style.width = (l.end - l.start) * PX + 'px';
      };
      el.onpointerup = () => { el.onpointermove = null; if (moved) { populateLabels(lane); refresh(); } };
    };
    el.ondblclick = async e => { e.stopPropagation(); const r = await form('Rename label', [['name', 'Name', 'text', l.name]]); if (r?.name) { l.name = r.name; populateLabels(lane); } };
    el.oncontextmenu = e => { e.preventDefault(); master.labels = labels().filter(x => x !== l); (master.buses || []).forEach(b => { if (b.link === l.id) b.link = 'send'; }); populateLabels(lane); refresh(); };
  }
}

function labelRow(width) {
  const el = row('Labels<br><small>double-click to add</small>', width, 34);
  el.classList.add('labelrow');
  const lane = el.querySelector('.lane');
  lane.ondblclick = e => {
    if (e.target !== lane) return;
    const start = snapTime(e.offsetX / PX);
    labels().push({ id: 'l' + Date.now(), name: 'Label ' + (labels().length + 1), start, end: start + tempo().bar });
    populateLabels(lane);
  };
  populateLabels(lane);
}

function effectRows(width) {
  (master.buses || []).forEach((b, i) => {
    const el = row(`<button>FX ${i + 1}</button><select title="Connect to"><option value="send">Sends</option><option value="master">Master</option></select>`, width, 44);
    const select = el.querySelector('select');
    labels().forEach(l => select.add(new Option('Master: ' + l.name, l.id)));
    select.value = b.link || 'send';
    select.onchange = () => { b.link = select.value; render(); refresh(); };
    el.querySelector('button').onclick = () => { busView = i; masterView = false; rack(); };
    const region = regionOf(b);
    if (!region) return;
    const block = el.querySelector('.lane').appendChild(document.createElement('div'));
    block.className = 'label adjust';
    block.textContent = b.fx.map(f => f.type).join(', ') || 'No effects yet';
    block.style.cssText = `left:${region[0] * PX}px;width:${region[1] === Infinity ? '100%' : (region[1] - region[0]) * PX + 'px'}`;
  });
}

function masterRow(width) {
  master.lane = 'volume';
  const el = autoRow(master, width, master.height || 60);
  el.classList.add('masterrow');
  el.querySelector('.head').innerHTML = '<button>Master</button><br><small>volume</small>';
  el.querySelector('button').onclick = () => { masterView = true; busView = -1; rack(); };
  $('stage').appendChild(el);
}

const renderTracks = render;
render = function () {
  const view = $('stage'), top = view.scrollTop, left = view.scrollLeft;
  renderTracks();
  const width = $('ruler').style.width;
  labelRow(width); effectRows(width); masterRow(width);
  view.scrollTop = top; view.scrollLeft = left; moveHead();
};
render();
