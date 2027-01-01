// shut old effects down completely: worklets keep processing until process() returns false
const KILL = `const __register = globalThis.registerProcessor;
const registerProcessor = (name, Base) => __register(name, class extends Base {
  constructor(o) { super(o); this.port.addEventListener('message', e => { if (e.data === '__kill') this.__dead = true; }); this.port.start(); }
  process(...a) { return this.__dead ? false : super.process(...a); }
});
`;
const addModuleBase = AudioWorklet.prototype.addModule;
AudioWorklet.prototype.addModule = async function (url, options) {
  const code = await (await fetch(url)).text();
  const wrapped = URL.createObjectURL(new Blob([KILL + code], { type: 'text/javascript' }));
  try { return await addModuleBase.call(this, wrapped, options); } finally { URL.revokeObjectURL(wrapped); }
};
let collecting = null;
const NodeBase = AudioWorkletNode;
window.AudioWorkletNode = class extends NodeBase {
  constructor(context, name, options) {
    super(context, name, options);
    if (collecting && !/meter|loud|vu/i.test(name)) collecting.push(this);
  }
};
const scheduleBase = schedule;
schedule = async (ac, ...args) => {
  const mine = collecting = [];
  try { const p = await scheduleBase(ac, ...args); p.worklets = mine; return p; }
  finally { if (collecting === mine) collecting = null; }
};
const freeBase = free;
free = p => {
  freeBase(p);
  p.worklets?.forEach(n => { n.port.postMessage('__kill'); n.disconnect(); });
};

// M S A as icons, grouped without gaps
Object.assign(ICONS, { mute: 'mute', solo: 'solo', automation: 'automation' });
function iconButtons() {
  document.querySelectorAll('#stage .track .head').forEach(head => {
    if (head.querySelector('.msa')) return;
    const group = document.createElement('div');
    group.className = 'msa';
    const buttons = [...head.querySelectorAll('button:not(.deltrack)')];
    buttons.forEach((b, i) => {
      const [key, letter, title] = [['mute', 'M', 'Mute'], ['solo', 'S', 'Solo'], ['automation', 'A', 'Automation']][i] || [];
      if (!key) return;
      b.title ||= title; b.innerHTML = icon(key) + `<span>${letter}</span>`;
      group.appendChild(b);
    });
    head.appendChild(group);
  });
}

// drag effects tracks to reorder them
function draggableBuses() {
  const rows = [...document.querySelectorAll('.autorow')].filter(r => r.querySelector('select[title="Connect to"]'));
  rows.forEach((el, i) => {
    el.classList.add('fxrow');
    const head = el.querySelector('.head');
    head.draggable = true;
    head.ondragstart = e => e.dataTransfer.setData('text/bus', i);
    el.ondrop = e => {
      const from = e.dataTransfer.getData('text/bus');
      if (from === '') return;
      e.preventDefault(); e.stopPropagation(); mark(null);
      const order = master.buses.map((b, n) => n);
      order.splice(i, 0, ...order.splice(Number(from), 1));
      tracks.forEach(t => { if (t.sends) t.sends = order.map(n => t.sends[n] || 0); });
      master.buses = order.map(n => master.buses[n]);
      busView = -1; render(); refresh();
    };
  });
}
addEventListener('dragover', e => {
  if (e.dataTransfer.types.includes('text/bus')) mark(e.target.closest?.('.fxrow'), 'drop-line');
});
const render22 = render; render = () => { render22(); iconButtons(); draggableBuses(); };
render();
