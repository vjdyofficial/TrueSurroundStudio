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
