// icon file names in icons/monosource (rename here to match your files)
const ICONS = { open: 'folder', save: 'save', audio: 'audio', midi: 'midi', add: 'add', play: 'play', stop: 'stop',
  split: 'split', del: 'delete', snap: 'grid', zout: 'zoom-out', zin: 'zoom-in', export: 'export',
  new: 'new', undo: 'undo', redo: 'redo', track: 'tune', output: 'surround', instrument: 'piano', effect: 'effects' };
const icon = key => `<img src="icons/monosource/${ICONS[key]}.svg" class="tint" alt="" onerror="this.remove()">`;
const summary = (key, title) => `<summary>${icon(key)}<b>${title}</b></summary>`;
const TIPS = { open: 'Open Ctrl+O', save: 'Save Ctrl+S', audio: 'Import audio Ctrl+I', midi: 'Import MIDI Ctrl+M', add: 'Add track Ctrl+T',
  play: 'Play/Pause Space', stop: 'Stop Enter', split: 'Split S', del: 'Delete Del', snap: 'Snap N', zout: 'Zoom out Ctrl+-', zin: 'Zoom in Ctrl+=', export: 'Export Ctrl+E' };
for (const [id, tip] of Object.entries(TIPS)) {
  const b = document.getElementById(id);
  b.title = tip;
  if (id === 'play') continue;
  b.innerHTML = icon(id) + `<span>${b.textContent.replace(/[▶■] /, '')}</span>`;
}
