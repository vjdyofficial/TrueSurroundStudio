---
title: Vocoder effect
---

# Vocoder effect

Turn speech or other audio into a one-note robot voice.

Found under **Modulation & movement**. Your audio shapes a single sawtooth note, which gives a one-pitch robot voice.

| Setting | Range | Default | What it does |
|---|---|---|---|
| Note | 24 to 72 | 45 (A2) | MIDI note number of the robot voice |
| Response (Hz) | 5 to 60 | 25 | Higher is crisper, lower is smoother |
| Mix | 0 to 1 | 1 | 0 is dry, 1 is fully vocoded |

Useful notes: 36 = C2, 45 = A2, 48 = C3, 57 = A3, 60 = C4.

## Tutorial: robot voice

1. Import a clear spoken recording onto a mono or stereo track.
2. Add **Vocoder**.
3. Play, with **Mix** at 1.
4. Set **Note** to 36 for a deep voice, or 57 for a higher one.
5. Raise **Response** if the words sound blurry.
6. Lower **Mix** to about 0.7 if you need more of the original for clarity.

It uses 12 bands and built-in Web Audio nodes to save CPU. The output is mono on L and R, and multichannel input is read from its first channel only.

## How it works

The input is split into 12 frequency bands from 120 Hz to 7200 Hz. The level of each band controls the same band of a sawtooth note, so the words shape the note.

## Recording tips

- Use a dry recording with little background noise.
- Speak clearly and keep a steady distance from the microphone.
- Lower the track volume if the result clips.

---

Previous: [Balance effect](balance.md) | [Home](index.md) | Next: [Logging](logging.md)
