// applies saved settings and handles recording
const readSettings = () => JSON.parse(localStorage.getItem('settings') || '{}');
async function applySettings() {
  const s = readSettings();
  ipcRenderer.send('theme', s.theme || 'system');
  if (!ctx.setSinkId) return;
  try { await ctx.setSinkId(s.output || ''); } catch { snack('Output device not available, using the previous one'); }
  const was = !!playing; stop();
  multi = ctx.destination.maxChannelCount >= 8;
  ctx.destination.channelCount = multi ? 8 : Math.min(2, ctx.destination.maxChannelCount);
  ctx.destination.channelInterpretation = multi ? 'discrete' : 'speakers';
  status(); if (was) run(play)();
}
let recorder = null;
async function record() {
  if (recorder) return recorder.stop();
  const s = readSettings(), from = head, track = cur, chunks = [];
  const stream = await navigator.mediaDevices.getUserMedia({ audio: {
    deviceId: s.input ? { exact: s.input } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  recorder = new MediaRecorder(stream, { audioBitsPerSecond: 320000 });
  recorder.ondataavailable = e => chunks.push(e.data);
  recorder.onstop = () => run(async () => {
    stream.getTracks().forEach(t => t.stop()); recorder = null; $('record').classList.remove('on'); stop();
    let file = path.join(os.tmpdir(), `take-${Date.now()}.webm`);
    await fs.promises.writeFile(file, Buffer.from(await new Blob(chunks).arrayBuffer()));
    file = await convertTake(file);
    head = from; cur = Math.min(track, tracks.length - 1);
    await addFiles([file]);
  })();
  recorder.start(); $('record').classList.add('on');
  // the timeline always runs while recording; muted unless "Play while recording" is on
  stop();
  run(async () => { await play(); if (!s.overdub && ctx.masterGain) ctx.masterGain.gain.value = 0; })();
}
$('record').onclick = run(record);
ipcRenderer.on('settings-changed', () => run(applySettings)());
run(applySettings)();
