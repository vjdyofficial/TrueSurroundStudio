---
title: Troubleshooting
---

# Troubleshooting

Quick checks for common problems.

| Problem | What to check |
|---|---|
| Balance or Vocoder is missing from the menu | Both `fx.js` and `renderer.js` are the latest versions |
| Messages appear twice | The file in `core/` was replaced |
| `console.log` is missing in DevTools | The **Info** level is enabled |
| Vocoder is silent | The track has audio on its first channel and Mix is above 0 |
| New Project still shows a track | `features.js` was replaced |

## Reporting a problem

Include the steps you took, the exact error text, a screenshot, and which files you replaced.

---

Previous: [Logging](logging.md) | [Home](index.md)
