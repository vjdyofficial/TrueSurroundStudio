// Video files are imported as regular audio clips by extracting their first audio stream.
(() => {
  const VIDEO_EXT = /\.(mp4|mkv|mov|webm|avi|m4v|wmv|flv|mpg|mpeg)$/i;
  const addAudioFiles = addFiles;

  async function extractVideoAudio(file) {
    const output = path.join(os.tmpdir(), `truesurround-video-audio-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
    try {
      await new Promise((resolve, reject) => {
        execFile(ffmpeg, ['-y', '-i', file, '-map', '0:a:0', '-vn', '-ac', '2', '-c:a', 'pcm_s16le', output],
          { windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
          (error, _stdout, stderr) => {
            if (!error) return resolve();
            const details = stderr.trim().split(/\r?\n/).at(-1);
            reject(new Error(`Could not extract audio from ${path.basename(file)}: ${details || error.message}`));
          });
      });
      return output;
    } catch (error) {
      await fs.promises.rm(output, { force: true });
      throw error;
    }
  }

  addFiles = async files => {
    const resolved = [], generated = [];
    let extracting = false;
    let imported = false;
    try {
      for (const file of files) {
        if (!VIDEO_EXT.test(file)) {
          resolved.push(file);
          continue;
        }
        if (!extracting) {
          loadingOverlay(true, 'Extracting audio from video…');
          extracting = true;
        }
        const audio = await extractVideoAudio(file);
        generated.push(audio);
        resolved.push({ file: audio, name: path.basename(file) });
      }
      await addAudioFiles(resolved);
      imported = true;
    } finally {
      try {
        if (!imported) {
          const used = new Set(tracks.flatMap(track => track.clips.map(clip => clip.file)));
          await Promise.all(generated.filter(file => !used.has(file)).map(file => fs.promises.rm(file, { force: true })));
        }
      } finally {
        if (extracting) loadingOverlay(false);
      }
    }
  };

  async function convertLegacyVideoTracks(projectTracks) {
    const converted = new Map();
    const generated = [];
    let extracting = false;
    let complete = false;
    try {
      for (const track of projectTracks) {
        let changed = false;
        for (const clip of track.clips || []) {
          if (!clip.isVideo || !clip.file) continue;
          if (!extracting) {
            loadingOverlay(true, 'Converting video clips to audio…');
            extracting = true;
          }
          const source = clip.file;
          if (!converted.has(source)) {
            const audio = await extractVideoAudio(source);
            generated.push(audio);
            converted.set(source, audio);
          }
          clip.file = converted.get(source);
          delete clip.isVideo;
          changed = true;
        }
        if (changed || track.kind === 'video') track.kind = 'stereo';
      }
      complete = true;
    } finally {
      try {
        if (!complete) await Promise.all(generated.map(file => fs.promises.rm(file, { force: true })));
      } finally {
        if (extracting) loadingOverlay(false);
      }
    }
  }

  window.convertLegacyVideoTracks = convertLegacyVideoTracks;
})();
