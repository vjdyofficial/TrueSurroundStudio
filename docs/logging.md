---
title: Logging
---

# Logging

See messages in DevTools and the Developer Console.

`console.log`, `debug`, `info`, `warn`, `error` and `clear` from the Studio and Piano Roll go to DevTools and the Developer Console. Status-line messages are logged too: those starting with `Error:` or `Preview:` as errors, the rest as normal logs.

## Tutorial: check logging

1. Open the Developer Console and DevTools.
2. In DevTools, run `console.log("log test")`.
3. Run `console.debug("debug test")`. Enable **Verbose** in the DevTools level filter to see it there.
4. Run `console.error("error test")`.
5. Confirm each message appears once in your Developer Console.

## How messages travel

`log-forward.js` loads first in each window. It writes to DevTools, then sends the message to `main.js` over the `renderer-log` channel, which passes it to the Developer Console.

---

Previous: [Vocoder effect](vocoder.md) | [Home](index.md) | Next: [Troubleshooting](troubleshooting.md)
