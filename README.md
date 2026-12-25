# TrueSurround Studio

VJDY Official Pictures — Electron multitrack editor foundation.

## Requirements
- Node.js 20+
- npm

## Run
```bash
npm install
npm start
```

## Current foundation
- Electron desktop shell with isolated preload bridge
- Audio and MIDI track creation
- Audio import through native file dialog
- Web Audio playback and per-track gain/pan
- AudioWorklet track processor module
- Basic MIDI-note playback using Web Audio oscillators
- Timeline, clip blocks, zoom, transport and inspector

## Current limitations
This is an early foundation, not a production DAW yet:
- Imported audio is decoded into memory; large-file streaming is not implemented.
- MIDI clips currently contain demo notes; there is no piano-roll editor or MIDI file import/export yet.
- Audio playback currently routes to stereo master output. Multichannel bus routing, surround panning and device-layout negotiation are next.
- Clip drag, trim, split, snapping, automation, save/load sessions and undo/redo are not implemented yet.
- FLAC decoding depends on Chromium's supported codecs.

## Architecture notes
Keep the audio engine independent from the renderer UI. Track objects should eventually route to named buses, and buses should own output channel configuration. Do not assume one track equals one output channel.
