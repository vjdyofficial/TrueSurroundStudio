---
title: Balance effect
---

# Balance effect

Trim the left or right side of a mix without touching C or SUB.

Found under **Stereo & spatial**. It lowers one side of the mix.

| Slider | Left group (L, RL, SL) | Right group (R, RR, SR) |
|---|---|---|
| -1 | Full | Silent |
| -0.5 | Full | Half |
| 0 | Full | Full |
| 0.5 | Half | Full |
| 1 | Silent | Full |

C and SUB always pass unchanged. A mono track is copied to both sides before balancing.

## Tutorial: hear each side

1. Add the 7.1 channel test track.
2. Open the effects panel and add **Balance**.
3. Start playback.
4. Move the slider to **1**. The left speakers fall silent.
5. Move it to **-1**. The right speakers fall silent.
6. Return it to **0**. Center and SUB should have stayed the same throughout.

With a stereo output device the channels are downmixed, so use 8-channel output to check each speaker.

## When to use it

- One side of a recording is louder than the other.
- You want to check the speakers on one side.
- A surround mix leans too far left or right. Start with small values such as 0.1.

---

Previous: [Automation](automation.md) | [Home](index.md) | Next: [Vocoder effect](vocoder.md)
