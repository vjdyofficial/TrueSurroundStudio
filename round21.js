// piano roll edits apply at once; audio renders in the background, then playback restarts
let rendering = false, again = false;
async function renderEdits() {
  if (rendering) return void (again = true);
  rendering = true;
  try {
    do {
      again = false;
      $('busy').hidden = false;
      await prepareMidi();     // the old sound keeps playing meanwhile
      await prepareShifts();
    } while (again);
    status(); refresh();
  } catch (e) { status('Error: ' + e.message); }
  finally { rendering = false; $('busy').hidden = true; }
}

const rollSnap = (d, t) => {
  const s = tempo().beat * Number(d.querySelector('#rollsnap').value);
  return Math.max(0, s ? Math.round(t / s) * s : t);
};

const baseKeyframes = keyframes;
keyframes = (d, clip, notes, cc, W) => {
  baseKeyframes(d, clip, notes, cc, W);
  const kind = d.querySelector('#evkind');
  d.querySelector('#rollok').hidden = true; // nothing left to apply

  const add = document.createElement('span');
  add.innerHTML = ' <input type="number" id="evvalue" min="0" max="127" value="64" title="Value 0 to 127"> <button id="evadd">+ Add event at playhead</button>';
  kind.parentElement.after(add);
  const sync = () => add.querySelector('#evadd').disabled = kind.value === 'v';
  kind.addEventListener('change', sync); sync();
  add.querySelector('#evadd').onclick = () => {
    const t = rollSnap(d, head - clip.start + clip.offset), c = Number(kind.value);
    const v = Math.max(0, Math.min(127, Math.round(Number(add.querySelector('#evvalue').value) || 0)));
    const old = cc.find(e => e.c === c && Math.abs(e.t - t) < 0.001);
    if (old) old.v = v; else cc.push({ t, c, v });
    kind.onchange();
  };

  const snapshotRoll = (n, e) => JSON.stringify([[...n].sort((a, b) => a.t - b.t || a.n - b.n), [...(e || [])].sort((a, b) => a.t - b.t || a.c - b.c)]);
  let last = snapshotRoll(clip.notes, clip.cc);
  const commit = () => setTimeout(() => {
    const now = snapshotRoll(notes, cc);
    if (now === last || !d.isConnected) return;
    last = now;
    const [n, e] = JSON.parse(now);
    clip.notes = n; clip.cc = e;
    clip.dur = Math.max(clip.dur, ...n.map(x => x.t + x.d - clip.offset));
    render(); renderEdits();
  });
  for (const type of ['pointerup', 'dblclick', 'contextmenu', 'click']) d.addEventListener(type, commit);
};
