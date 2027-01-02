// Mirrors this window's console to DevTools (original methods) and the Developer Console (renderer-log).
// Load first, before any other script, so startup messages are captured.
(() => {
  if (window.__logForwarding) return;
  window.__logForwarding = true;
  const { ipcRenderer } = require("electron");
  const name = document.currentScript?.dataset.window || "Studio";

  const text = (a) => {
    if (a instanceof Error) return a.stack || a.message;
    if (typeof a !== "object" || a === null) return String(a);
    try {
      const seen = new WeakSet();
      return JSON.stringify(a, (_k, v) => {
        if (typeof v === "bigint") return `${v}n`;
        if (typeof v === "object" && v !== null) {
          if (seen.has(v)) return "[Circular]";
          seen.add(v);
        }
        return v;
      });
    } catch {
      return String(a);
    }
  };
  const send = (event, args) => {
    try {
      ipcRenderer.send("renderer-log", {
        event,
        msg: args.map(text).join(" "),
        time: new Date().toISOString(),
        window: name,
      });
    } catch {}
  };

  // Later scripts may assign console.log (e.g. to feed a status bar). Keep ours in front:
  // DevTools and the Developer Console get every message, then the other script's handler runs.
  for (const level of ["log", "debug", "info", "warn", "error", "clear"]) {
    const native = console[level].bind(console);
    let hook = null;
    let busy = false; // stops duplicates when the hook calls the console it replaced
    const forward = (...args) => {
      if (busy) return;
      busy = true;
      try {
        native(...args);
        send(level, args);
        hook?.(...args);
      } finally {
        busy = false;
      }
    };
    Object.defineProperty(console, level, {
      configurable: true,
      enumerable: true,
      get: () => forward,
      set: (fn) => { hook = fn === forward ? null : fn; },
    });
  }
  window.addEventListener("error", (e) => send("error", [`${e.message} (${e.filename}:${e.lineno})`]));
  window.addEventListener("unhandledrejection", (e) => send("error", ["Unhandled promise rejection:", e.reason]));
})();
