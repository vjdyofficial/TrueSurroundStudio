// renders MIDI notes and CC events through a SoundFont: node synth-render.mjs job.json out.raw
import fs from 'node:fs';
import { SpessaSynthProcessor, SoundBankLoader } from 'spessasynth_core';
const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), sr = job.sampleRate;
const synth = new SpessaSynthProcessor(sr);
const bytes = fs.readFileSync(job.soundfont);
synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), 'main');
await synth.ready;
const events = [];
for (const n of job.notes) {
  const ch = job.drums ? 9 : n.ch ?? 0, program = job.program >= 0 ? job.program : n.p ?? 0;
  events.push([n.t, 1, () => { synth.programChange(ch, program); synth.noteOn(ch, n.n, Math.max(1, Math.round(n.v * 127))); }]);
  events.push([n.t + n.d, 0, () => synth.noteOff(ch, n.n)]);
}
const channels = new Set(job.notes.map(n => job.drums ? 9 : n.ch ?? 0));
for (const e of job.cc) events.push([e.t, 0.5, () => channels.forEach(ch => synth.controllerChange(ch, e.c, e.v))]);
events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const length = Math.ceil(job.seconds * sr), L = new Float32Array(length), R = new Float32Array(length);
for (let at = 0, i = 0; at < length; at += 128) {
  while (i < events.length && events[i][0] * sr <= at) events[i++][2]();
  synth.process(L, R, at, Math.min(128, length - at));
}
const out = new Float32Array(length * 2);
for (let i = 0; i < length; i++) { out[i * 2] = L[i]; out[i * 2 + 1] = R[i]; }
fs.writeFileSync(process.argv[3], Buffer.from(out.buffer));
