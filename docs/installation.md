---
title: Installation
---

# Installation

Update your copy of the project before following the other pages.

Use the **latest** copy of each file. `fx.js` and `renderer.js` were delivered more than once, and the Vocoder versions include all earlier changes.

| File | Goes in | What changed |
|---|---|---|
| `fx.js` | project root | Balance and Vocoder effects |
| `renderer.js` | project root | Effect menu, status logging, blank projects |
| `automation.js` | project root | Pan overlap fix, middle curve handle |
| `features.js`, `app.js`, `export.js`, `extras.js`, `studio-v2.js` | project root | Blank project support |
| `log-forward.js` (new), `index.js`, `index.html`, `piano-roll.html` | project root | Console forwarding |
| `monosource_console_logs_override.js` | `core/` | Prevents duplicate log messages |

## Steps

1. Commit or back up your project, for example with `git commit -am "before update"`.
2. Copy each file in the table to the listed folder, replacing the old one.
3. Restart the app.
4. Open DevTools and check for errors during startup.

To undo uncommitted changes, run `git restore .`, and delete `log-forward.js`, which is a new file.

---

[Home](index.md) | Next: [Channel layout](channels.md)
