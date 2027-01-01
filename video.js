// video.js: Video Track support, drag-and-drop video import, and external Picture-in-Picture window via IPC
(() => {
  const VIDEO_EXT = /\.(mp4|mkv|mov|webm|avi|m4v|wmv|flv|mpg|mpeg)$/i;
  const RES_MAP = { '360p': 360, '480p': 480, '720p': 720, '1080p': 1080, 'native': 0 };

  // Register Video track kind
  KIND_META.video = { label: 'Video', icon: 'videoclip', channels: 2 };
  const _origTrackKind = trackKind;
  trackKind = t => {
    if (t?.kind === 'video' || t?.clips?.some(c => c.isVideo)) return 'video';
    return _origTrackKind(t);
  };

  extraCommands['add-video'] = () => addTrackOfKind('video');
  extraCommands['toggle-pip'] = () => togglePip();

  let pipOpen = false, lastSync = 0;

  function setPipOpen(on) {
    pipOpen = !!on;
    ipcRenderer.send('video-pip-open', pipOpen);
    const btn = $('pipbtn');
    if (btn) btn.classList.toggle('on', pipOpen);
    if (pipOpen) setTimeout(() => syncVideoAtPlayhead(true), 150);
  }

  function togglePip() { setPipOpen(!pipOpen); }

  ipcRenderer.on('video-pip-closed', () => {
    pipOpen = false;
    const btn = $('pipbtn');
    if (btn) btn.classList.remove('on');
  });

  function activeVideoClip(time = head) {
    for (const t of tracks) {
      if (trackKind(t) !== 'video' || t.mute) continue;
      for (const c of t.clips) {
        if (!c.isVideo || !c.file) continue;
        if (time >= c.start && time < c.start + c.dur) return c;
      }
    }
    return null;
  }

  function syncVideoAtPlayhead(force = false) {
    if (!pipOpen) return;
    const s = prefs();
    const fps = Number(s.videoFps) || 30;
    const now = performance.now();
    if (!force && now - lastSync < 1000 / fps) return;
    lastSync = now;

    const resKey = (s.videoRes || '720p').toLowerCase();
    const resH = RES_MAP[resKey] ?? 720;
    const resLabel = resH ? `${resH}p` : 'Native';
    const clip = activeVideoClip(head);
    const { pathToFileURL } = require('url');
    ipcRenderer.send('video-pip-sync', {
      src: clip ? pathToFileURL(clip.file).href : '',
      time: clip ? Math.max(0, (clip.offset || 0) + (head - clip.start)) : 0,
      playing: !!playing,
      muted: !s.videoAudio,
      tc: typeof timecode === 'function' ? timecode(head) : head.toFixed(2) + 's',
      resLabel
    });
  }

  // Keep external PiP window synced on every playhead move, play, pause, and stop
  const _origMoveHead = moveHead;
  moveHead = () => {
    _origMoveHead();
    syncVideoAtPlayhead(false);
  };
  const _origStop = stop;
  stop = () => {
    _origStop();
    syncVideoAtPlayhead(true);
  };
  const _origPlay = play;
  play = async () => {
    await _origPlay();
    syncVideoAtPlayhead(true);
  };
  const _origSeekTo = typeof seekTo === 'function' ? seekTo : null;
  if (_origSeekTo) {
    seekTo = time => {
      _origSeekTo(time);
      syncVideoAtPlayhead(true);
    };
  }

  // Topbar PiP toggle button (uses IPC to open the external always-on-top Picture-in-Picture window)
  if (!$('pipbtn')) {
    const b = document.createElement('button');
    b.id = 'pipbtn';
    b.title = 'Toggle Video Picture-in-Picture window';
    b.innerHTML = `<img src="icons/monosource/picture_in_picture.svg" class="tint" alt="PiP"><span>PiP</span>`;
    b.onclick = togglePip;
    $('props')?.before(b);
  }

  // Extend the Add Track popup menu to include Video Track
  if ($('add')) {
    $('add').onclick = e => {
      e.stopPropagation();
      const r = $('add').getBoundingClientRect();
      popMenu(r.left, r.bottom + 4, [
        ['Mono Track', () => addTrackOfKind('mono')],
        ['Stereo Track', () => addTrackOfKind('stereo')],
        ['Multichannel Track (7.1)', () => addTrackOfKind('multi')],
        ['MIDI Track', () => addTrackOfKind('midi')],
        ['Video Track', () => addTrackOfKind('video')]
      ]);
    };
  }

  // Import a video file onto a Video Track and open external PiP window
  async function importVideoFile(file) {
    loadingOverlay(true, 'Importing video…');
    try {
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      const { pathToFileURL } = require('url');
      probe.src = pathToFileURL(file).href;
      const dur = await new Promise((resolve) => {
        probe.onloadedmetadata = () => resolve(isFinite(probe.duration) ? probe.duration : 10);
        probe.onerror = () => resolve(10);
        setTimeout(() => resolve(10), 4000);
      });

      let vTrack = tracks.find(t => trackKind(t) === 'video');
      if (!vTrack) {
        vTrack = newTrack('video');
        vTrack.name = 'Video';
        tracks.push(vTrack);
      }
      const clip = {
        file,
        name: path.basename(file),
        start: head,
        offset: 0,
        dur,
        isVideo: true
      };
      vTrack.clips.push(clip);
      cur = tracks.indexOf(vTrack);
      render();
      if (prefs().videoPipAuto !== false) setPipOpen(true);
      syncVideoAtPlayhead(true);
      snack(`Imported video: ${clip.name}`);
    } finally {
      loadingOverlay(false);
    }
  }

  const _origDrop = window.ondrop;
  window.ondrop = e => {
    const { webUtils } = require('electron');
    const dropped = [...e.dataTransfer.files].map(f => webUtils.getPathForFile(f));
    const videos = dropped.filter(f => VIDEO_EXT.test(f));
    if (videos.length) {
      e.preventDefault();
      e.stopPropagation();
      run(async () => {
        for (const v of videos) await importVideoFile(v);
      })();
      return;
    }
    _origDrop?.(e);
  };

  const _origDraw = draw;
  draw = (el, c, force) => {
    if (c?.isVideo) {
      const cv = el.querySelector('canvas');
      if (cv && cv.width) cv.width = 0;
      el.classList.add('video-clip');
      return;
    }
    _origDraw(el, c, force);
  };

  ipcRenderer.on('settings-changed', () => syncVideoAtPlayhead(true));
  window.importVideoFile = importVideoFile;
  window.togglePip = togglePip;
})();
