// BPM and time signature, saved with the master track
const tempo = () => { const [num, den] = (master.sig || '4/4').split('/').map(Number), beat = 60 / (master.bpm || 120) * 4 / den; return { num, beat, bar: beat * num }; };
const barLabel = time => { const { num, beat } = tempo(), n = Math.floor(time / beat + 1e-6); return `${Math.floor(n / num) + 1}.${n % num + 1}`; };
function syncTempo() { $('bpm').value = master.bpm || 120; $('sig').value = master.sig || '4/4'; }
(() => {
  const el = id => document.getElementById(id); // runs before renderer.js
  const box = document.createElement('div');
  box.id = 'tempo'; box.className = 'group';
  box.innerHTML = `<button id="clockmode" title="Switch between Timecode and Beats">TC</button><input type="number" id="bpm" min="20" max="300" title="BPM"><span>BPM</span>
    <select id="sig" title="Time signature">${['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '12/8'].map(s => `<option>${s}</option>`).join('')}</select><span id="barpos">1.1</span>`;
  el('clock').after(box);
  el('bpm').onchange = e => { master.bpm = Math.max(20, Math.min(300, Number(e.target.value) || 120)); syncTempo(); render(); };
  el('sig').onchange = e => { master.sig = e.target.value; render(); };
  el('bpm').value = 120; el('sig').value = '4/4';
})();
