// left panel tabs and Connection Racks (route a track to any of the 8 outputs)
const racks = () => master.racks ||= [];
const linked = t => racks().filter(r => t.links?.includes(r.id));

function routingDialog(r) {
  const d = document.body.appendChild(document.createElement('dialog'));
  const has = (from, to) => r.map.some(m => m[0] === from && m[1] === to);
  d.innerHTML = `<form method="dialog"><h4>Routing</h4><label>Name <input type="text" id="rname"></label><small>Rows are track channels, columns are outputs</small>
    <table><tr><th></th>${CH.map(n => `<th>${n}</th>`).join('')}</tr>${CH.map((n, from) => `<tr><th>${from + 1}</th>${CH.map((x, to) => `<td><input type="checkbox" data-from="${from}" data-to="${to}" ${has(from, to) ? 'checked' : ''}></td>`).join('')}</tr>`).join('')}</table>
    <button value="ok">Apply</button> <button value="">Cancel</button></form>`;
  d.querySelector('#rname').value = r.name;
  d.showModal();
  d.onclose = () => {
    if (d.returnValue === 'ok') {
      r.name = d.querySelector('#rname').value.trim() || r.name;
      r.map = [...d.querySelectorAll('[data-from]:checked')].map(el => [Number(el.dataset.from), Number(el.dataset.to)]);
      render(); refresh();
    }
    d.remove();
  };
}

const panelWithRadar = surroundPanel; // used by effects track settings

(function tabs() {
  const side = $('leftside');
  $('mvol').parentElement.id = 'mbox';
  $('spec').closest('details').id = 'specbox';
  const bar = document.createElement('div');
  bar.className = 'tabs';
  bar.innerHTML = '<button data-tab="master">Master</button><button data-tab="effects">Effects</button>';
  side.prepend(bar);
  const show = tab => { side.dataset.tab = tab; bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab)); };
  bar.onclick = e => e.target.dataset.tab && show(e.target.dataset.tab);
  // anything that opens an effect chain jumps to the Effects tab
  document.addEventListener('click', e => { if (e.target.closest('#mfx, .autorow .head button')) show('effects'); });
  show('master');
})();
render();
