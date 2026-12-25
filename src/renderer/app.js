const $ = id => document.getElementById(id);

const state = {
  tracks: [],
  selectedTrackId: null,
  nextTrackId: 1,
  zoom: 100,
  context: null,
  master: null,
  playing: false,
  startTime: 0,
  playhead: 0,
  raf: 0,
  activeSources: [],
  duration: 60
};

const uid = () => state.nextTrackId++;
const fmt = seconds => {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(3).padStart(6, "0")}`;
};

async function ensureAudio() {
  if (state.context) {
    if (state.context.state === "suspended") await state.context.resume();
    return;
  }
  state.context = new AudioContext({ sampleRate: 48000 });
  await state.context.audioWorklet.addModule("../audio/track-processor.js").catch(async () => {
    await state.context.audioWorklet.addModule("src/audio/track-processor.js");
  });
  state.master = state.context.createGain();
  state.master.connect(state.context.destination);
}

function createTrack(type, name) {
  const track = {
    id: uid(), type, name: name || `${type === "audio" ? "Audio" : "MIDI"} ${state.tracks.filter(t => t.type === type).length + 1}`,
    gain: 0.85, pan: 0, muted: false, solo: false, clips: [], color: type === "audio" ? "#ff4c96" : "#54a8ff"
  };
  state.tracks.push(track);
  state.selectedTrackId = track.id;
  render();
}

function render() {
  renderRuler();
  const list = $("trackList");
  list.innerHTML = "";
  state.tracks.forEach(track => {
    const row = document.createElement("div");
    row.className = `track-row ${track.id === state.selectedTrackId ? "selected" : ""}`;
    row.dataset.id = track.id;

    const header = document.createElement("div");
    header.className = "track-header";
    header.innerHTML = `<div class="track-type ${track.type}">${track.type === "audio" ? "WAV" : "MIDI"}</div><div class="track-name"></div><div class="track-buttons"><button data-action="mute" title="Mute">M</button><button data-action="solo" title="Solo">S</button></div>`;
    header.querySelector(".track-name").textContent = track.name;
    header.querySelector('[data-action="mute"]').classList.toggle("active", track.muted);
    header.querySelector('[data-action="solo"]').classList.toggle("active", track.solo);
    header.addEventListener("click", e => {
      const action = e.target.dataset.action;
      if (action) {
        track[action === "mute" ? "muted" : "solo"] = !track[action === "mute" ? "muted" : "solo"];
        render();
      } else {
        state.selectedTrackId = track.id;
        render();
      }
    });

    const lane = document.createElement("div");
    lane.className = "track-lane";
    lane.style.width = `${Math.max(600, state.duration * state.zoom)}px`;
    lane.addEventListener("click", e => {
      if (e.target === lane) {
        state.playhead = Math.max(0, (e.clientX - lane.getBoundingClientRect().left) / state.zoom);
        updatePlayhead();
      }
    });

    track.clips.forEach(clip => {
      const block = document.createElement("div");
      block.className = `clip ${track.type}`;
      block.style.left = `${clip.start * state.zoom}px`;
      block.style.width = `${Math.max(24, clip.duration * state.zoom)}px`;
      block.style.setProperty("--clip-color", track.color);
      block.innerHTML = `<span class="clip-title"></span>`;
      block.querySelector(".clip-title").textContent = clip.name;
      lane.appendChild(block);
    });

    row.append(header, lane);
    list.appendChild(row);
  });
  $("sessionInfo").textContent = `${state.tracks.length} tracks · ${state.tracks.reduce((n,t) => n + t.clips.length, 0)} clips`;
  renderInspector();
  updatePlayhead();
}

function renderRuler() {
  const ruler = $("ruler");
  ruler.innerHTML = '<div class="ruler-label">TIME</div>';
  const width = Math.max(600, state.duration * state.zoom);
  ruler.style.width = `${width}px`;
  for (let sec = 0; sec <= state.duration; sec += 5) {
    const tick = document.createElement("div");
    tick.className = "ruler-tick";
    tick.style.left = `${sec * state.zoom}px`;
    tick.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    ruler.appendChild(tick);
  }
}

function renderInspector() {
  const track = state.tracks.find(t => t.id === state.selectedTrackId);
  const root = $("inspectorContent");
  if (!track) {
    root.innerHTML = '<div class="empty-inspector"><div class="empty-icon">◈</div><strong>No track selected</strong><p>Select a track to edit its controls.</p></div>';
    return;
  }
  root.innerHTML = `
    <div class="inspector-track"><div class="track-type ${track.type}">${track.type.toUpperCase()}</div><strong class="inspector-name"></strong></div>
    <label class="control-label">VOLUME <output id="gainValue">${Math.round(track.gain * 100)}%</output></label>
    <input id="gainControl" type="range" min="0" max="2" step="0.01" value="${track.gain}">
    <label class="control-label">PAN <output id="panValue">${track.pan.toFixed(2)}</output></label>
    <input id="panControl" type="range" min="-1" max="1" step="0.01" value="${track.pan}">
    <div class="inspector-divider"></div>
    <div class="detail-line"><span>Track type</span><b>${track.type === "audio" ? "Audio" : "MIDI"}</b></div>
    <div class="detail-line"><span>Clips</span><b>${track.clips.length}</b></div>
    <div class="detail-line"><span>Output</span><b>Master (stereo)</b></div>
    <p class="inspector-note">Multichannel output assignment will be added with the surround routing system.</p>`;
  root.querySelector(".inspector-name").textContent = track.name;
  $("gainControl").addEventListener("input", e => { track.gain = Number(e.target.value); $("gainValue").textContent = `${Math.round(track.gain * 100)}%`; });
  $("panControl").addEventListener("input", e => { track.pan = Number(e.target.value); $("panValue").textContent = track.pan.toFixed(2); });
}

function updatePlayhead() {
  $("timeReadout").textContent = fmt(state.playhead);
  let line = $("playhead");
  if (!line) {
    line = document.createElement("div");
    line.id = "playhead";
    $("timelineContent").appendChild(line);
  }
  line.style.left = `${160 + state.playhead * state.zoom}px`;
  line.style.height = `${Math.max(90, state.tracks.length * 78 + 40)}px`;
}

async function importAudio() {
  const files = await window.studio.openAudio();
  if (!files.length) return;
  await ensureAudio();
  for (const file of files) {
    const track = {
      id: uid(), type: "audio", name: file.name, gain: 0.85, pan: 0, muted: false, solo: false, clips: [],
      color: "#ff4c96", buffer: null
    };
    const raw = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
    track.buffer = await state.context.decodeAudioData(raw.buffer);
    track.clips.push({ name: file.name, start: 0, duration: track.buffer.duration, buffer: track.buffer });
    state.duration = Math.max(state.duration, track.buffer.duration + 10);
    state.tracks.push(track);
    state.selectedTrackId = track.id;
  }
  render();
}

async function play() {
  await ensureAudio();
  if (state.playing) return;
  state.playing = true;
  state.startTime = state.context.currentTime - state.playhead;
  state.activeSources = [];
  const hasSolo = state.tracks.some(t => t.solo);

  for (const track of state.tracks) {
    if (track.type === "audio" && track.buffer && !track.muted && (!hasSolo || track.solo)) {
      const source = state.context.createBufferSource();
      source.buffer = track.buffer;
      const processor = new AudioWorkletNode(state.context, "track-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: "max"
      });
      processor.parameters.get("gain").setValueAtTime(track.gain, state.context.currentTime);
      processor.parameters.get("pan").setValueAtTime(track.pan, state.context.currentTime);
      source.connect(processor).connect(state.master);
      const offset = Math.min(state.playhead, track.buffer.duration);
      if (offset < track.buffer.duration) {
        source.start(0, offset);
        state.activeSources.push(source);
      }
    } else if (track.type === "midi" && !track.muted && (!hasSolo || track.solo)) {
      scheduleMidiTrack(track);
    }
  }
  $("playBtn").classList.add("playing");
  const tick = () => {
    if (!state.playing) return;
    state.playhead = state.context.currentTime - state.startTime;
    if (state.playhead >= state.duration) { stop(); return; }
    updatePlayhead();
    state.raf = requestAnimationFrame(tick);
  };
  tick();
}

function scheduleMidiTrack(track) {
  for (const clip of track.clips) {
    for (const note of (clip.notes || [])) {
      const start = clip.start + note.start;
      const end = start + note.duration;
      if (end <= state.playhead) continue;
      const when = state.context.currentTime + Math.max(0, start - state.playhead);
      const osc = state.context.createOscillator();
      const gain = state.context.createGain();
      const amp = track.gain * (note.velocity ?? 0.7) * 0.12;
      osc.type = "sawtooth";
      osc.frequency.value = 440 * Math.pow(2, (note.pitch - 69) / 12);
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(amp, when + 0.015);
      gain.gain.setValueAtTime(amp, when + Math.max(0.02, end - start - 0.03));
      gain.gain.linearRampToValueAtTime(0, when + Math.max(0.04, end - start));
      osc.connect(gain).connect(state.master);
      osc.start(when);
      osc.stop(when + Math.max(0.05, end - start) + 0.02);
    }
  }
}

function stop() {
  state.playing = false;
  cancelAnimationFrame(state.raf);
  for (const source of state.activeSources) { try { source.stop(); } catch {} }
  state.activeSources = [];
  $("playBtn").classList.remove("playing");
}

$("addAudioBtn").addEventListener("click", () => createTrack("audio"));
$("addMidiBtn").addEventListener("click", () => {
  const track = { id: uid(), type: "midi", name: `MIDI ${state.tracks.filter(t => t.type === "midi").length + 1}`, gain: 0.85, pan: 0, muted: false, solo: false, clips: [{ name: "MIDI Clip", start: 0, duration: 8, notes: [
    { pitch: 60, start: 0, duration: 1, velocity: 0.8 },
    { pitch: 64, start: 1, duration: 1, velocity: 0.8 },
    { pitch: 67, start: 2, duration: 1.5, velocity: 0.8 }
  ] }], color: "#54a8ff" };
  state.tracks.push(track); state.selectedTrackId = track.id; state.duration = Math.max(state.duration, 20); render();
});
$("importBtn").addEventListener("click", importAudio);
$("playBtn").addEventListener("click", play);
$("stopBtn").addEventListener("click", () => { stop(); state.playhead = 0; updatePlayhead(); });
$("zoomIn").addEventListener("click", () => { state.zoom = Math.min(300, state.zoom + 20); $("zoomLabel").textContent = `${state.zoom} px/s`; render(); });
$("zoomOut").addEventListener("click", () => { state.zoom = Math.max(40, state.zoom - 20); $("zoomLabel").textContent = `${state.zoom} px/s`; render(); });

createTrack("audio", "Audio 1");
createTrack("midi", "MIDI 1");
render();
