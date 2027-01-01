let activeInput = null;

function setupColorInput(inp) {
  if (inp.dataset.truesceneColorSetup === "true") return;

  inp.dataset.truesceneColorSetup = "true";
  inp.addEventListener("click", (e) => {
    e.preventDefault();
    activeInput = inp;
    ipcRenderer.send("open-color-dialog", inp.value);
  });
}

document.querySelectorAll("input[type=color]").forEach(setupColorInput);

const colorInputObserver = new MutationObserver((records) => {
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;

      if (node.matches("input[type=color]")) {
        setupColorInput(node);
      }

      node.querySelectorAll("input[type=color]").forEach(setupColorInput);
    }
  }
});

colorInputObserver.observe(document.body, {
  childList: true,
  subtree: true,
});

ipcRenderer.on("apply-color", (event, color) => {
  if (activeInput) {
    activeInput.value = color;
    activeInput.dispatchEvent(new Event("input", { bubbles: true }));
    activeInput.dispatchEvent(new Event("change", { bubbles: true }));
  }
});

window.addEventListener("keydown", (e) => {
  if (e.altKey && e.key === "F4") {
    e.preventDefault();
    ipcRenderer.send("close-this-window");
  }
});

// Forward Studio console output to the Developer Console window
(() => {
  const serialize = (args) =>
    args
      .map((a) => {
        if (a instanceof Error) return a.stack || a.message;
        if (typeof a === "object" && a !== null) {
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        }
        return String(a);
      })
      .join(" ");

  for (const level of ["log", "warn", "error", "info", "debug", "clear"]) {
    const orig = console[level].bind(console);
    console[level] = (...args) => {
      orig(...args);
      try {
        ipcRenderer.send("renderer-log", {
          event: level,
          msg: level === "clear" ? "" : serialize(args),
          time: new Date().toISOString(),
          window: "Studio",
        });
      } catch {}
    };
  }

  window.addEventListener("error", (e) => {
    try {
      ipcRenderer.send("renderer-log", {
        event: "error",
        msg: `${e.message} (${e.filename}:${e.lineno})`,
        time: new Date().toISOString(),
        window: "Studio",
      });
    } catch {}
  });

  window.addEventListener("unhandledrejection", (e) => {
    try {
      ipcRenderer.send("renderer-log", {
        event: "error",
        msg: `Unhandled promise rejection: ${e.reason?.stack || e.reason}`,
        time: new Date().toISOString(),
        window: "Studio",
      });
    } catch {}
  });
})();