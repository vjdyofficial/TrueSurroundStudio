// renders MIDI notes and CC events through a SoundFont: node synth-render.mjs job.json out.raw
import fs from 'node:fs';
import { SpessaSynthProcessor, SoundBankLoader } from 'spessasynth_core';
const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), sr = job.sampleRate;
const synth = new SpessaSynthProcessor(sr);
const bytes = fs.readFileSync(job.soundfont);
synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), 'main');
await synth.ready;
const events = [];
const drumSet = new Set(Array.isArray(job.drumChannels) ? job.drumChannels : []);
if (job.drums) drumSet.add(9);
const mapCh = raw => {
  const ch = raw ?? 0;
  return (job.drums || drumSet.has(ch)) ? 9 : ch;
};
const hasProgEvents = new Set((job.cc || []).filter(e => e.type === 'program').map(e => mapCh(e.ch)));
for (const n of job.notes) {
  const ch = mapCh(n.ch);
  const program = job.program >= 0 ? job.program : n.p ?? 0;
  events.push([n.t, 1, () => {
    if (job.program >= 0 || !hasProgEvents.has(ch)) synth.programChange(ch, program);
    synth.noteOn(ch, n.n, Math.max(1, Math.round((n.v ?? 0.8) * 127)));
  }]);
  events.push([n.t + n.d, 0, () => synth.noteOff(ch, n.n)]);
}
for (const e of job.cc || []) {
  const ch = mapCh(e.ch);
  if (e.type === 'program') {
    events.push([e.t, 0.4, () => { if (job.program < 0) synth.programChange(ch, e.v); }]);
  } else if (e.type === 'pitch') {
    events.push([e.t, 0.5, () => synth.pitchWheel(ch, e.v)]);
  } else {
    events.push([e.t, 0.5, () => synth.controllerChange(ch, e.c, e.v)]);
  }
}
events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const length = Math.ceil(job.seconds * sr), L = new Float32Array(length), R = new Float32Array(length);
for (let at = 0, i = 0; at < length; at += 128) {
  while (i < events.length && events[i][0] * sr <= at) events[i++][2]();
  synth.process(L, R, at, Math.min(128, length - at));
}
const out = new Float32Array(length * 2);
for (let i = 0; i < length; i++) { out[i * 2] = L[i]; out[i * 2 + 1] = R[i]; }
fs.writeFileSync(process.argv[3], Buffer.from(out.buffer));
