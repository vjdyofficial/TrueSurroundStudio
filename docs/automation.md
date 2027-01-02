---
title: Automation
---

# Automation

Change volume and pan over time.

Each segment between two points has one round handle in its middle.

| Action | Result |
|---|---|
| Click an empty spot | Adds a point |
| Drag a point | Moves it |
| Drag the middle handle up or down | Curves the segment |
| Shift + click a point | Types an exact time and value |
| Right-click a point | Deletes it |

Ranges are 0 to 1.5 for volume and -1 (left) to 1 (right) for pan. Very steep curves stop at these limits.

## Tutorial: a smooth left-to-right pan

1. Use a track in stereo pan mode and show its pan automation lane.
2. Click near the start at **-1**.
3. Click about four seconds later at **1**.
4. Drag the middle handle **up**, so the sound moves right early and settles slowly.
5. Drag it **down**, so the sound stays left longer and then sweeps across.
6. Play it back and compare.

The old "setValueCurveAtTime overlaps" error is avoided because the scheduler now uses short linear ramps.

## Tips

- Start with two points and one curve, then add more only where needed.
- Avoid placing two points at the same time unless you want a sudden jump.
- Listen through each join between segments.

---

Previous: [New Project](new-project.md) | [Home](index.md) | Next: [Balance effect](balance.md)
