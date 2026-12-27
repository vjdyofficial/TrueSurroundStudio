// docked piano roll extras, select all, export status, FX colors, lyrics track
KEYS['mod+KeyA'] = 'selectall';
extraCommands.selectall = () => { picked.clear(); allClips().forEach(c => picked.add(c)); sel = allClips()[0] || null; paintSelection(); };

for (const id of ['new', 'undo', 'redo', 'split']) {
  const b = $(id), text = b.textContent;
  if (!b.querySelector('img')) b.innerHTML = icon(id) + `<span>${text}</span>`;
}

// export progress, right side of the status bar
const exportBox = document.body.appendChild(document.createElement('div'));
exportBox.id = 'exportstatus';
const exportState = (text = '') => exportBox.textContent = text;

// lyrics: a timeline row, written into the export as tags and an .lrc file
const lyrics = () => (master.lyrics ||= []).sort((a, b) => a.start - b.start);
const lrcTime = t => { const cs = Math.round(t * 100); return `${pad2(cs / 6000)}:${pad2(cs / 100 % 60)}.${pad2(cs % 100)}`; };
const lrcText = () => lyrics().map(l => `[${lrcTime(l.start)}]${l.text}`).join('\n');
async function editLyric(l) {
  const r = await form('Lyric line', [['text', 'Text', 'text', l.text], ['start', 'Start (s)', 'number', +l.start.toFixed(2)]]);
  if (!r) return;
  const length = l.end - l.start;
  l.text = r.text; l.start = Math.max(0, Number(r.start) || 0); l.end = l.start + length;
  if (!lyrics().includes(l)) master.lyrics.push(l);
  render();
}
function lyricsRow(width) {
  const lane = row('Lyrics<br><small>double-click to add</small>', width, 34).querySelector('.lane');
  lane.ondblclick = e => {
    if (e.target !== lane) return;
    const start = snapTime(e.offsetX / PX);
    editLyric({ text: '', start, end: start + tempo().bar });
  };
  for (const l of lyrics()) {
    const el = lane.appendChild(document.createElement('div'));
    el.className = 'label'; el.textContent = l.text;
    el.style.cssText = `left:${l.start * PX}px;width:${(l.end - l.start) * PX}px`;
    el.title = 'Drag to move, drag the right edge to resize, double-click to edit, right-click to delete';
    el.onpointerdown = e => {
      if (e.button !== 0) return;
      const resize = e.offsetX > el.offsetWidth - 8, x = e.clientX, { start, end } = l;
      let moved = false;
      el.setPointerCapture(e.pointerId);
      el.onpointermove = m => {
        const d = (m.clientX - x) / PX; moved ||= Math.abs(m.clientX - x) > 3;
        if (!moved) return;
        if (resize) l.end = Math.max(start + 0.1, snapTime(end + d));
        else { l.start = snapTime(start + d); l.end = l.start + end - start; }
        el.style.left = l.start * PX + 'px'; el.style.width = (l.end - l.start) * PX + 'px';
      };
      el.onpointerup = () => { el.onpointermove = null; if (moved) render(); };
    };
    el.ondblclick = () => editLyric(l);
    el.oncontextmenu = e => { e.preventDefault(); master.lyrics = lyrics().filter(x => x !== l); render(); };
  }
}

// effects track colors
const fxColor = b => b.color || '#7a5ea8';
function paintFx() {
  const rows = [...document.querySelectorAll('.autorow')].filter(r => r.querySelector('select[title="Connect to"]'));
  (master.buses || []).forEach((b, i) => {
    if (rows[i]) rows[i].querySelector('.head').style.boxShadow = `inset 5px 0 ${fxColor(b)}`;
    const block = rows[i]?.querySelector('.adjust');
    if (block) { block.style.borderColor = fxColor(b); block.style.background = fxColor(b) + '55'; }
  });
  document.querySelectorAll('#buses .busrow').forEach((row, i) => row.style.borderLeft = `4px solid ${fxColor(master.buses[i] || {})}`);
  const out = $('busout');
  if (out && !$('bcolor') && master.buses?.[busView]) {
    const b = master.buses[busView], label = document.createElement('label');
    label.innerHTML = 'Color <input type="color" id="bcolor">';
    out.querySelector('summary').after(label);
    $('bcolor').value = fxColor(b);
    $('bcolor').onchange = e => { b.color = e.target.value; render(); };
  }
}
const render15 = render;
render = () => {
  const view = $('stage'), top = view.scrollTop;
  render15(); lyricsRow($('ruler').style.width); paintFx(); view.scrollTop = top; moveHead();
};
const rack15 = rack; rack = () => { rack15(); paintFx(); };
const panel15 = panel; panel = () => { panel15(); paintFx(); };
render();
