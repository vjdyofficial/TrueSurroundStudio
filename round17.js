// reopen the last project, effects rack names and raw input
let openedFile = false;
ipcRenderer.on('file', () => openedFile = true);
setInterval(() => { if (projectPath) localStorage.setItem('lastProject', projectPath); }, 500);
setTimeout(() => {
  const last = localStorage.getItem('lastProject');
  if (!openedFile && !projectPath && last && fs.existsSync(last)) run(() => openPath(last))();
}, 1200);

const busName = i => master.buses?.[i]?.name || `FX ${i + 1}`;
function decorateBuses() {
  document.querySelectorAll('#buses .busrow').forEach((row, i) => row.querySelector('button').textContent = busName(i));
  [...document.querySelectorAll('.autorow')].filter(r => r.querySelector('select[title="Connect to"]'))
    .forEach((row, i) => row.querySelector('.head button').textContent = busName(i));
  document.querySelectorAll('#side [data-bus]').forEach(el => {
    const text = el.closest('label').firstChild;
    if (text.nodeType === 3) text.textContent = 'To ' + busName(Number(el.dataset.bus));
  });
  const title = $('rack').querySelector('h4');
  if (title && busView >= 0) title.textContent = `Effects, ${busName(busView)}`;

  const out = $('busout'), b = master.buses?.[busView];
  if (!out || !b || $('bname')) return;
  const box = document.createElement('div');
  box.innerHTML = `<label>Name <input type="text" id="bname"></label>
    <label title="Take the track before volume and pan, all 8 channels">Raw input <input type="checkbox" class="switch" id="braw"></label>`;
  out.querySelector('summary').after(box);
  $('bname').value = b.name || '';
  $('bname').placeholder = `FX ${busView + 1}`;
  $('bname').onchange = e => { b.name = e.target.value.trim(); render(); };
  $('braw').checked = !!b.raw;
  $('braw').onchange = e => {
    b.raw = e.target.checked;
    if (b.raw) { b.mode = 'grid'; b.map ||= CH.map((n, i) => [i, i]); }
    panel(); refresh();
  };
}
const render17 = render; render = () => { render17(); decorateBuses(); };
const rack17 = rack; rack = () => { rack17(); decorateBuses(); };
const panel17 = panel; panel = () => { panel17(); decorateBuses(); };
render();
