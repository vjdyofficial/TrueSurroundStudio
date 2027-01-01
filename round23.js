// loop icon, piano roll scrub ruler and tempo grid
$('loop').innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z"/></svg>';
let rollShift = 0; // project time where the clip's note time 0 sits

const keyframes23 = keyframes;
keyframes = (d, clip, notes, cc, W) => {
  keyframes23(d, clip, notes, cc, W);
  const view = d.querySelector('#rollview'), grid = d.querySelector('#rollgrid');
  const ruler = document.createElement('div');
  ruler.id = 'rollruler';
  ruler.innerHTML = '<div></div>';
  view.before(ruler);
  const strip = ruler.firstChild, width = parseFloat(grid.style.width);
  strip.style.width = width + 'px';
  view.addEventListener('scroll', () => ruler.scrollLeft = view.scrollLeft);
  const line = grid.appendChild(document.createElement('div'));
  line.className = 'rollhead';

  let drawn = '', knob;
  const drawGrid = () => {
    rollShift = clip.start - clip.offset;
    const { beat, bar } = tempo(), first = (((-rollShift) % bar) + bar) % bar;
    const px = v => v * W + 'px';
    grid.style.backgroundImage = 'linear-gradient(90deg, var(--text) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px), linear-gradient(var(--line) 1px, transparent 1px)';
    grid.style.backgroundSize = `${px(bar)} 12px, ${px(beat)} 12px, ${px(beat)} 12px`;
    grid.style.backgroundPosition = `${px(first)} 0, ${px(first % beat)} 0, 0 0`;
    strip.innerHTML = '';
    for (let t = first % beat; t * W < width; t += beat) {
      const mark = strip.appendChild(document.createElement('span'));
      mark.style.left = t * W + 'px';
      mark.textContent = barLabel(t + rollShift + 0.0001);
    }
    knob = strip.appendChild(document.createElement('i'));
  };

  const seek = e => {
    head = Math.max(0, (e.clientX - strip.getBoundingClientRect().left) / W + rollShift);
    moveHead();
  };
  ruler.onpointerdown = e => {
    const was = !!playing; stop();
    ruler.setPointerCapture(e.pointerId); seek(e);
    ruler.onpointermove = seek;
    ruler.onpointerup = () => { ruler.onpointermove = null; if (was) run(play)(); };
  };

  (function follow() {
    if (!d.isConnected) return;
    const key = [master.bpm, master.sig, clip.start, clip.offset].join();
    if (key !== drawn) { drawn = key; drawGrid(); }
    const x = (head - rollShift) * W;
    line.style.left = x + 'px';
    knob.style.left = x + 'px';
    if (playing && x > view.scrollLeft + view.clientWidth - 80) view.scrollLeft = x - 60;
    requestAnimationFrame(follow);
  })();
};
