const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  Menu,
  nativeTheme,
  shell,
} = require("electron");

const path = require("path");
const os = require("os");
const { spawn } = require("child_process");
const fs = require("fs");
const fsp = require("fs").promises;

app.setAppUserModelId("app.vjdyofficial.media.truesurround");

let mainWindow;
let aboutWindow = [null, null]; // [About App, About Electron]
let consoleWindow;
let consoleVisible = false;
let currentMenu = null;
let exporting = false;
let loadingBusy = false;

// keep originals
const originalConsole = {
  log: console.log,
  warn: console.warn,
  error: console.error,
  info: console.info,
  debug: console.debug,
  clear: console.clear,
};

let isDarkMode = nativeTheme.shouldUseDarkColors;
let isCrashed = false;

function setConsoleMenuChecked(checked) {
  consoleVisible = !!checked;
  // Keep the source template in sync so future menu rebuilds preserve the state
  const viewMenu = menu.find((m) => m.label === "View");
  const templateItem = viewMenu?.submenu?.find((i) => i.id === "showConsole");
  if (templateItem) templateItem.checked = consoleVisible;
  // Update the active menu bar item and re-apply on Windows if not locked
  if (exporting || loadingBusy) return;
  const activeMenu = Menu.getApplicationMenu() || currentMenu;
  const liveItem = activeMenu?.getMenuItemById("showConsole");
  if (liveItem) liveItem.checked = consoleVisible;
  if (currentMenu && currentMenu !== activeMenu) {
    const curItem = currentMenu.getMenuItemById("showConsole");
    if (curItem) curItem.checked = consoleVisible;
  }
  if (mainWindow && !mainWindow.isDestroyed() && activeMenu) {
    mainWindow.setMenu(activeMenu);
  }
}

function toggleConsoleWindow() {
  if (!consoleWindow || consoleWindow.isDestroyed()) return;
  if (consoleWindow.isVisible()) consoleWindow.hide();
  else {
    consoleWindow.show();
    consoleWindow.focus();
  }
}

ipcMain.on("toggle-console", () => toggleConsoleWindow());

const _pendingConsoleLogs = [];
function sendToConsoleWindow(type, args) {
  const payload = {
    event: type,
    msg: args
      .map((a) =>
        typeof a === "object" ? JSON.stringify(a, null, 2) : String(a),
      )
      .join(" "),
    time: new Date().toISOString(),
  };
  if (!consoleWindow || consoleWindow.isDestroyed() || consoleWindow.webContents.isLoading()) {
    _pendingConsoleLogs.push({ channel: "main-log", payload });
    if (_pendingConsoleLogs.length > 200) _pendingConsoleLogs.shift();
    return;
  }
  consoleWindow.webContents.send("main-log", payload);
}

console.log = (...args) => {
  originalConsole.log(...args);
  sendToConsoleWindow("log", args);
};

console.warn = (...args) => {
  originalConsole.warn(...args);
  sendToConsoleWindow("warn", args);
};

console.error = (...args) => {
  originalConsole.error(...args);
  sendToConsoleWindow("error", args);
};

console.info = (...args) => {
  originalConsole.info(...args);
  sendToConsoleWindow("info", args);
};

console.debug = (...args) => {
  originalConsole.debug(...args);
  sendToConsoleWindow("debug", args);
};

console.clear = (...args) => {
  originalConsole.clear(...args);
  sendToConsoleWindow("clear", args);
};

function createConsole() {
  return new Promise((resolve) => {
    consoleWindow = new BrowserWindow({
      title: "Developer Console",
      width: 1000,
      height: 800,
      minWidth: 600,
      minHeight: 400,
      useContentSize: true,
      icon: path.join(__dirname, "icon.png"),
      show: false,
      alwaysOnTop: false,
      skipTaskbar: false,
      resizable: true,
      frame: true,
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: "#00000000",
        symbolColor: !nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
        height: 32,
      },
      hasShadow: true,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: false,
        nodeIntegration: true,
        subpixelFontScaling: true,
        devTools: !app.isPackaged,
        backgroundThrottling: false,
        defaultFontFamily: {
          standard: "Segoe UI",
          sansSerif: "Roboto",
          serif: "Noto Serif",
          monospace: "Roboto Mono",
        },
      },
    });
    consoleWindow.loadFile("console.html");
    addListenerWindow(consoleWindow);
    consoleWindow.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url); // Open in default browser
      return { action: "deny" }; // Prevent Electron from opening it internally
    });
    consoleWindow.webContents.on("will-navigate", (event, url) => {
      if (
        !consoleWindow.isDestroyed() &&
        url !== consoleWindow.webContents.getURL()
      ) {
        event.preventDefault();
        shell.openExternal(url);
      }
    });
    consoleWindow.on("close", (e) => {
      e.preventDefault();
      consoleWindow.hide();
      setConsoleMenuChecked(false);
    });
    consoleWindow.on("show", () => setConsoleMenuChecked(true));
    consoleWindow.on("hide", () => setConsoleMenuChecked(false));

    const template = [];

    const menu = Menu.buildFromTemplate(template);
    consoleWindow.setMenu(menu);

    consoleWindow.webContents.once("did-finish-load", () => {
      console.log("Console window created. loading workspace...");
      resolve(); // ← THIS is what await waits for
    });
  });
}

function colorSymbol() {
  const baseColor = isDarkMode ? "#FFFFFF" : "#000000";
  return baseColor;
}

function colorSymbolInactive() {
  const baseColor = isDarkMode ? "#FFFFFF80" : "#00000080";
  return baseColor;
}

ipcMain.on("set-pinwindow", (event, bool) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  window.setAlwaysOnTop(bool);
  window.webContents.send("icon-pinwindow", bool);
});

function addListenerWindow(window) {
  window.on("blur", () => {
    window.setTitleBarOverlay({
      color: "#00000000",
      symbolColor: colorSymbolInactive(),
      height: 32,
    });
    if (!isCrashed) window.webContents.send("window_state", "inactive");
  });

  window.on("focus", () => {
    window.setTitleBarOverlay({
      color: "#00000000",
      symbolColor: colorSymbol(),
      height: 32,
    });
    if (!isCrashed) window.webContents.send("window_state", "active");
  });

  // Update on theme change
  nativeTheme.on("updated", () => {
    if (window.isFocused()) {
      window.setTitleBarOverlay({
        color: "#00000000",
        symbolColor: colorSymbol(),
        height: 32,
      });
    } else {
      window.setTitleBarOverlay({
        color: "#00000000",
        symbolColor: colorSymbolInactive(),
        height: 32,
      });
    }
    // optional: skip sending if crashed
    if (!isCrashed) {
      const state = window.isFocused() ? "active" : "inactive";
      window.webContents.send("window_state", state);
    }
  });
}

const item = (label, accelerator, id) => ({
  label,
  accelerator,
  registerAccelerator: false,
  click: () => mainWindow.webContents.send("menu", id),
});

let fontPickerProcess = null;
let fontPickerPending = null;
let fontPickerQueue = Promise.resolve();

function startFontPicker(hwnd) {
  if (fontPickerProcess && !fontPickerProcess.killed) {
    return fontPickerProcess;
  }

  const script = path.join(
    __dirname,
    "modules",
    "powershell",
    "font-picker.ps1",
  );

  fontPickerProcess = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-STA",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-OwnerHandle",
      hwnd,
    ],
    {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );

  let buffer = "";

  fontPickerProcess.stdout.on("data", (data) => {
    buffer += data.toString();

    let newline;

    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);

      if (!line) continue;

      try {
        const result = JSON.parse(line);

        if (fontPickerPending) {
          fontPickerPending.resolve(result);
          fontPickerPending = null;
        }
      } catch (error) {
        console.error("[FONT PICKER] Invalid response:", line);
      }
    }
  });

  fontPickerProcess.stderr.on("data", (data) => {
    console.error("[FONT PICKER PS]", data.toString());
  });

  fontPickerProcess.on("error", (error) => {
    console.error("[FONT PICKER] Process error:", error);

    if (fontPickerPending) {
      fontPickerPending.reject(error);
      fontPickerPending = null;
    }

    fontPickerProcess = null;
  });

  fontPickerProcess.on("close", (code) => {
    console.log("[FONT PICKER] PowerShell exited:", code);

    if (fontPickerPending) {
      fontPickerPending.reject(new Error("Font picker process exited."));
      fontPickerPending = null;
    }
    fontPickerProcess = null;
  });

  return fontPickerProcess;
}

function sendFontPickerRequest(options) {
  return new Promise((resolve, reject) => {
    if (!fontPickerProcess || fontPickerProcess.killed) {
      return reject(new Error("Font picker process is not running."));
    }

    fontPickerPending = { resolve, reject };

    const request = JSON.stringify(options) + "\n";

    fontPickerProcess.stdin.write(request, (error) => {
      if (error && fontPickerPending) {
        fontPickerPending.reject(error);
        fontPickerPending = null;
      }
    });
  });
}

ipcMain.handle("FONT_PICKER_OPEN", (event, options = {}) => {
  // Serialize requests to avoid opening two dialogs at once
  fontPickerQueue = fontPickerQueue.then(async () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return [];
    }

    const minSize = Number(options.minSize ?? 8);
    const maxSize = Number(options.maxSize ?? 24);

    if (
      !Number.isInteger(minSize) ||
      !Number.isInteger(maxSize) ||
      minSize < 1 ||
      maxSize < minSize ||
      maxSize > 1000
    ) {
      throw new Error("Invalid font size range.");
    }

    const handleBuffer = mainWindow.getNativeWindowHandle();

    const hwnd =
      handleBuffer.length >= 8
        ? handleBuffer.readBigUInt64LE(0).toString()
        : handleBuffer.readUInt32LE(0).toString();

    startFontPicker(hwnd);

    return await sendFontPickerRequest({
      minSize,
      maxSize,
    });
  });

  return fontPickerQueue;
});

const packageJson = JSON.parse(
  fs.readFileSync(path.join(__dirname, "package.json")),
);
const electronVersion = process.versions.electron;
const electronBuilderVersion =
  packageJson.devDependencies?.["electron-builder"] || "Not found";
const buildID = 2601251556; // YYMMDDHHMM format
const appVersion = app.getVersion();
const chromiumVersion = process.versions.chrome;
const nodeVersion = process.versions.node;
let splashWindowClose = false;

ipcMain.on("close-this-window", (event) => {
  CloseWindowConfirm();
});

const sep = { type: "separator" };
const menu = [
  {
    label: "File",
    submenu: [
      item("New Project", "CmdOrCtrl+N", "new"),
      item("Open Project…", "CmdOrCtrl+O", "open"),
      item("Save", "CmdOrCtrl+S", "save"),
      item("Save As…", "CmdOrCtrl+Shift+S", "saveas"),
      sep,
      item("Metadata…", null, "metadata"),
      sep,
      item("Import Audio…", "CmdOrCtrl+I", "audio"),
      item("Import MIDI…", "CmdOrCtrl+M", "midi"),
      item("Import Raw Audio…", null, "import-raw"),
      item("Export…", "CmdOrCtrl+E", "export"),
      sep,
      item("Settings…", "CmdOrCtrl+,", "settings"),
      sep,
      {
        label: "Exit App",
        accelerator: "Alt+F4",
        registerAccelerator: false,
        click: () => CloseWindowConfirm(),
      },
    ],
  },
  {
    label: "Edit",
    submenu: [
      item("Undo", "CmdOrCtrl+Z", "undo"),
      item("Redo", "CmdOrCtrl+Shift+Z", "redo"),
      sep,
      item("Copy", "CmdOrCtrl+C", "copy"),
      item("Paste", "CmdOrCtrl+V", "paste"),
      item("Duplicate Clip", "CmdOrCtrl+J", "duplicate"),
      item("Select All", "CmdOrCtrl+A", "selectall"),
      item("Deselect", "CmdOrCtrl+D", "deselect"),
      sep,
      item("Split Clip", "S", "split"),
      item("Delete Clip", "Delete", "del"),
      sep,
      item("Trim Start to Playhead", "Alt+[", "trim-start"),
      item("Trim End to Playhead", "Alt+]", "trim-end"),
      item("Move Start to Playhead", "[", "move-start"),
      item("Move End to Playhead", "]", "move-end"),
    ],
  },
  {
    label: "Tracks",
    submenu: [
      {
        label: "Add Track",
        submenu: [
          item("Mono Track", null, "add-mono"),
          item("Stereo Track", null, "add-stereo"),
          item("Multichannel Track (7.1)", null, "add-multi"),
          item("MIDI Track", null, "add-midi-track"),
          item("Video Track", null, "add-video"),
        ],
      },
      item("Add Effects Track", null, "add-fx-bus"),
      item("Add MIDI Clip", null, "add-midi"),
      sep,
      item("Duplicate Track", "CmdOrCtrl+Shift+J", "dup-track"),
      item("Delete Current Track", null, "del-track"),
    ],
  },
  {
    label: "Generate",
    submenu: [
      item("Noise…", null, "gen-noise"),
      item("Oscillator…", null, "gen-osc"),
      item("Chirp / Sweep…", null, "gen-chirp"),
      item("Silence…", null, "gen-silence"),
      item("DTMF Tone…", null, "gen-dtmf"),
      item("7.1 Channel Test…", null, "gen-test71"),
    ],
  },
  {
    label: "Effects",
    submenu: [
      item("Load Effect Preset…", null, "fx-load-preset"),
      item("Save Effect Preset…", null, "fx-save-preset"),
      sep,
      item("Master Effects", null, "fx-master"),
      item("Clear Effects on Current Target", null, "fx-clear"),
    ],
  },
  {
    label: "Transport",
    submenu: [
      item("Play / Pause", "Space", "toggle"),
      item("Stop", "Enter", "stop"),
      item("Record", "R", "record"),
      sep,
      item("Toggle Loop", "L", "loop"),
      item("Toggle Metronome", null, "metro"),
      sep,
      item("Previous Label / Start", null, "prev"),
      item("Next Label / End", null, "next"),
    ],
  },
  {
    label: "View",
    submenu: [
      item("Zoom In", "CmdOrCtrl+=", "zin"),
      item("Zoom Out", "CmdOrCtrl+-", "zout"),
      sep,
      item("Toggle Snap", "N", "snap"),
      item("Toggle Timecode / Beats", null, "clockmode"),
      item("Toggle Continuous Scroll", null, "toggle-cscroll"),
      item("Toggle Properties Panel", null, "toggle-props"),
      item("Toggle Video PiP", null, "toggle-pip"),
      sep,
      {
        label: "Row Size",
        submenu: [
          item("Small", null, "size-small"),
          item("Default", null, "size-default"),
          item("Big", null, "size-big"),
        ],
      },
      sep,
      {
        id: "showConsole",
        label: "Developer Console",
        type: "checkbox",
        checked: false,
        accelerator: "Ctrl+Shift+D",
        click: () => toggleConsoleWindow(),
      },
    ],
  },
  {
    label: "Help",
    submenu: [
      {
        label: "DevTools",
        visible: !app.isPackaged,
        accelerator: "Ctrl+Shift+I",
        click: () => mainWindow.webContents.openDevTools(),
      },
      {
        label: "Welcome",
        click: () => createWelcome(),
      },
      {
        label: "Documentation",
        click: () =>
          shell.openExternal(
            "https://vjdyofficial.github.io/docs/truesorround/",
          ),
      },
      {
        label: "About App",
        click: () => ABOUTAPP(),
      },
      {
        label: "About Electron",
        click: () => ABOUTELECTRON(),
      },
    ],
  },
];

function createSplash() {
  console.log("Initiating App... Please wait...");
  return new Promise((resolve) => {
    splashWindow = new BrowserWindow({
      title: "APLoading Screen",
      width: 800,
      height: 400,
      backgroundColor: "#00000000",
      icon: path.join(__dirname, "icon.png"),
      minimizable: false,
      parent: mainWindow,
      modal: true, // start non-modal
      resizable: false,
      show: false,
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: "#00000000",
        symbolColor: "#ffffff",
        height: 46,
      },
      autoHideMenuBar: true,
      skipTaskbar: false,
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: false,
        nodeIntegration: true,
        devTools: false,
        preload: path.join(__dirname, "preload.js"),
      },
    });
    splashWindow.loadFile("splash.html");

    splashWindow.on("close", (e) => {
      e.preventDefault();
      if (!splashWindowClose) {
        app.exit(0);
      }
    });

    splashWindow.webContents.once("did-finish-load", () => {
      splashWindow.show();
      createWindows();
      console.log("Initiated.");
      resolve(); // ← THIS is what await waits for
    });
  });
}

const ABOUTAPP = (event) => {
  if (aboutWindow[0]) {
    return;
  }
  // Center the aboutWindow[0] based on mainWindow's position and size
  const mainBounds = mainWindow.getBounds();
  const aboutWidth = 800;
  const aboutHeight = 700;
  const x = mainBounds.x + Math.round((mainBounds.width - aboutWidth) / 2);
  const y = mainBounds.y + Math.round((mainBounds.height - aboutHeight) / 2);

  aboutWindow[0] = new BrowserWindow({
    width: aboutWidth,
    minWidth: aboutWidth,
    maxWidth: aboutWidth,
    height: aboutHeight,
    minHeight: aboutHeight,
    maxHeight: 700,
    x,
    y,
    title: "About",
    icon: path.join(__dirname, "icon.png"),
    parent: mainWindow, // Make it a child of mainWindow
    modal: true, // This blocks interaction with mainWindow
    maximizable: false, // 🚫 no maximize button
    minimizable: false,
    skipTaskbar: false,
    closable: true,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      // devTools: !app.isPackaged
    },
  });

  // aboutWindow[0].webContents.openDevTools();

  aboutWindow[0].loadFile("about.html");

  // Cleanup reference when closed
  aboutWindow[0].on("closed", () => {
    aboutWindow[0] = null;
  });

  // aboutWindow[0].webContents.openDevTools({});

  // 🧠 Intercept any attempt to open a new window (target="_blank", etc.)
  aboutWindow[0].webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url); // Open in default browser
    return { action: "deny" }; // Prevent Electron from opening it internally
  });

  // 🚫 Prevent navigation to external sites inside the same window
  aboutWindow[0].webContents.on("will-navigate", (event, url) => {
    if (url !== mainWindow.webContents.getURL()) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  aboutWindow[0].webContents.on("before-input-event", (event, input) => {
    if (input.key === "Escape") {
      aboutWindow[0].close();
    }
  });

  aboutWindow[0].webContents.on("did-finish-load", (e) => {
    aboutWindow[0].webContents.send(
      "sendInfo",
      electronBuilderVersion,
      appVersion,
      chromiumVersion,
      electronVersion,
      nodeVersion,
      buildID,
    );
    aboutWindow[0].show();
  });
};

const ABOUTELECTRON = (event) => {
  if (aboutWindow[1]) {
    return;
  }
  // Center the aboutWindow[1] based on mainWindow's position and size
  const mainBounds = mainWindow.getBounds();
  const aboutWidth = 800;
  const aboutHeight = 700;
  const x = mainBounds.x + Math.round((mainBounds.width - aboutWidth) / 2);
  const y = mainBounds.y + Math.round((mainBounds.height - aboutHeight) / 2);

  aboutWindow[1] = new BrowserWindow({
    width: aboutWidth,
    minWidth: aboutWidth,
    maxWidth: aboutWidth,
    height: aboutHeight,
    minHeight: aboutHeight,
    maxHeight: 700,
    x,
    y,
    title: "About",
    icon: path.join(__dirname, "icon.png"),
    parent: mainWindow, // Make it a child of mainWindow
    modal: true, // This blocks interaction with mainWindow
    maximizable: false, // 🚫 no maximize button
    minimizable: false,
    skipTaskbar: false,
    closable: true,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      // devTools: !app.isPackaged
    },
  });

  // aboutWindow[1].webContents.openDevTools();

  aboutWindow[1].loadFile("aboutelectron.html");

  // Cleanup reference when closed
  aboutWindow[1].on("closed", () => {
    aboutWindow[1] = null;
  });

  // aboutWindow[1].webContents.openDevTools({});

  // 🧠 Intercept any attempt to open a new window (target="_blank", etc.)
  aboutWindow[1].webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url); // Open in default browser
    return { action: "deny" }; // Prevent Electron from opening it internally
  });

  // 🚫 Prevent navigation to external sites inside the same window
  aboutWindow[1].webContents.on("will-navigate", (event, url) => {
    if (url !== mainWindow.webContents.getURL()) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  aboutWindow[1].webContents.on("before-input-event", (event, input) => {
    if (input.key === "Escape") {
      aboutWindow[1].close();
    }
  });

  aboutWindow[1].webContents.on("did-finish-load", (e) => {
    aboutWindow[1].webContents.send(
      "sendInfo",
      electronBuilderVersion,
      appVersion,
      chromiumVersion,
      electronVersion,
      nodeVersion,
      buildID,
    );
    aboutWindow[1].show();
  });
};

let closeAsking = false;
async function CloseWindowConfirm() {
  if (exporting || loadingBusy) {
    dialog.showMessageBox(mainWindow, {
      type: "warning",
      title: "Digital TrueSurround Studio",
      message: exporting
        ? "Can't perform this action, the export is ongoing, please wait."
        : "Can't perform this action while a project is loading, please wait.",
    });
    return;
  }
  if (closeAsking || !mainWindow || mainWindow.isDestroyed()) return;
  closeAsking = true;
  const inPage = (code) => mainWindow.webContents.executeJavaScript(code);
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: "question",
      buttons: ["Cancel", "Exit only", "Close File and Exit", "Restart"],
      defaultId: 1,
      cancelId: 0,
      title: "Digital TrueSurround Studio",
      message: "What are you going to do?",
    });
    if (response === 0) return;
    // Ask to save only if there are unsaved changes; Cancel keeps the app open
    const dirty = await inPage("isDirty()");
    if (dirty) {
      const saveChoice = await dialog.showMessageBox(mainWindow, {
        type: "question",
        message: "Save changes to this project?",
        detail: "Unsaved changes will be lost.",
        buttons: ["Save", "Don't save", "Cancel"],
        defaultId: 0,
        cancelId: 2,
      });
      if (saveChoice.response === 2) return;
      if (saveChoice.response === 0) {
        if (!(await inPage("save(false).then(() => !isDirty())"))) return;
      }
    }
    if (response === 2) await inPage("localStorage.removeItem('lastProject')");
    mainWindow.webContents.session.flushStorageData();
    if (response === 3) app.relaunch();
    app.exit(0);
  } finally {
    closeAsking = false;
  }
}
function createWindow() {
  mainWindow = new BrowserWindow({
    minWidth: 1280,
    minHeight: 800,
    width: 1400,
    height: 900,
    show: false,
    title: "Studio",
    icon: path.join(__dirname, "icon.png"),
    backgroundColor: "#1c1d1f",
    webPreferences: {
      contextIsolation: false,
      noDeprecation: true,
      devTools: !app.isPackaged,
      nodeIntegration: true,
      nodeIntegrationInWorker: true,
      preload: path.join(__dirname, "preload.js"),
      backgroundThrottling: false,
    },
  });

  mainWindow.on("close", async (e) => {
    e.preventDefault();
    await CloseWindowConfirm();
  });

  const run = (cmd, arg) => () =>
    mainWindow.webContents.send("truescene:menu", cmd, arg);
}

ipcMain.handle("dialog:confirm", async (event, options = {}) => {
  const parent = BrowserWindow.fromWebContents(event.sender);

  const {
    message = "Are you sure?",
    title = "Confirmation",
    confirmText = "Continue",
    cancelText = "Cancel",
    type = "warning",
  } = options;

  const result = await dialog.showMessageBox(parent, {
    type,
    title,
    message,
    buttons: [cancelText, confirmText],
    defaultId: 1,
    cancelId: 0,
    noLink: true,
  });

  return result.response === 1;
});

ipcMain.handle("dialog:alert", async (event, options = {}) => {
  const parent = BrowserWindow.fromWebContents(event.sender);

  const {
    message = "",
    title = "Notice",
    okText = "OK",
    type = "info",
  } = options;

  await dialog.showMessageBox(parent, {
    type,
    title,
    message,
    buttons: [okText],
    defaultId: 0,
    noLink: true,
  });

  return true;
});

let WelcomeWindow;

function createWelcome() {
  WelcomeWindow = new BrowserWindow({
    title: "Welcome",
    useContentSize: true,
    width: 800,
    height: 600,
    backgroundColor: "#00000000",
    icon: path.join(__dirname, "icon.png"),
    parent: mainWindow, // Make it a child of mainWindow
    modal: true, // This blocks interaction with mainWindow
    resizable: false,
    show: false,
    maximizable: false, // 🚫 no maximize button
    minimizable: false,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#00000000",
      symbolColor: "#ffffff",
      height: 46,
    },
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      devTools: false,
    },
  });

  WelcomeWindow.loadFile("welcome.html");

  WelcomeWindow.webContents.on("did-finish-load", () => {
    WelcomeWindow.show();
  });

  WelcomeWindow.on("closed", () => {
    settings.firsttime = false;
    saveSettings(settings); // your existing JSON save function
    WelcomeWindow = null;
  });

  ipcMain.on("action_dff9", (event) => {
    if (WelcomeWindow && !WelcomeWindow.isDestroyed()) {
      WelcomeWindow.destroy();
      mainWindow.webContents.send("start-spotlight-tutorial");
    }
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const settingsPath = path.join(
  app.getPath("appData"),
  "TrueScene Studio",
  "settings.json",
);
let forceAcrylicWindow = false;

// ---- Factory Reset ----
const appDataFolder = path.dirname(settingsPath);

// ✅ Load settings
function loadSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    return {
      firsttime: true,
    }; // default
  }
}

// ✅ Save settings
function saveSettings(settings) {
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
}

// Load settings before app ready
const settings = loadSettings();

function loadWindowBounds() {
  // Load window bounds from settings if available
  if (settings.windowBounds) {
    mainWindow.setBounds(settings.windowBounds);
  }

  if (settings.windowMaximized) {
    mainWindow.maximize();
  } else {
    mainWindow.show();
  }

  function saveWindowBounds() {
    if (!mainWindow.isMaximized()) {
      settings.windowBounds = mainWindow.getBounds();
      saveSettings(settings);
    }
  }

  mainWindow.on("moved", saveWindowBounds);
  mainWindow.on("resized", saveWindowBounds);

  mainWindow.on("maximize", () => {
    settings.windowMaximized = true;
    saveSettings(settings);
  });

  mainWindow.on("unmaximize", () => {
    settings.windowMaximized = false;
    settings.windowBounds = mainWindow.getBounds();
    saveSettings(settings);
  });
}

let SUPPORTED_RAWIMAGEFILES = [
  "dng",
  "nef",
  "nrw",
  "cr2",
  "cr3",
  "crw",
  "arw",
  "raf",
  "orf",
  "rw2",
  "pef",
  "srw",
  "raw",
  "rwl",
  "3fr",
  "iiq",
];
let SUPPORTED_IMAGEFILES = [
  "jpg",
  "jpeg",
  "png",
  "gif",
  "bmp",
  "heif",
  "avif",
  "webp",
  "apng",
];

const PROJECT_FILES = /\.(truesrs|truesrsfx|wav|mp3|flac|ogg|m4a|mid|midi|webm|aac|opus|aiff|aif|caf|wma|mp4)$/i;
let rendererReady = false;
const waitingFiles = [];
ipcMain.on("renderer-ready", () => {
  rendererReady = true;
  waitingFiles.splice(0).forEach((f) => mainWindow.webContents.send("file", f));
});
function handleFile(filePath) {
  if (typeof filePath === "string" && PROJECT_FILES.test(filePath)) {
    const full = path.resolve(filePath);
    if (rendererReady) mainWindow.webContents.send("file", full);
    else waitingFiles.push(full);
    return;
  }
  if (typeof filePath !== "string" || !detectFileSupport(filePath)) return;

  if (filePath.includes(".cube")) {
    mainWindow.webContents.send("cube", filePath);
  } else if (filePath.toLowerCase().endsWith(".tsc")) {
    mainWindow.webContents.send("preset-file", filePath);
  } else {
    mainWindow.webContents.send("import-image", filePath);
  }
}

function detectFileSupport(arg) {
  if (typeof arg !== "string") return false;
  if (PROJECT_FILES.test(arg)) return true;
  const ext = path.extname(arg).slice(1).toLowerCase();
  return (
    SUPPORTED_IMAGEFILES.includes(ext) ||
    SUPPORTED_RAWIMAGEFILES.includes(ext) ||
    ext === "cube" ||
    ext === "tsc"
  );
}

function fileExecute(listArg) {
  const file = listArg.find(
    (arg) => typeof arg === "string" && detectFileSupport(arg),
  );
  if (file) {
    handleFile(file);
  }
}

async function createWindows() {
  await delay(1000);
  splashWindow.webContents.send("onload", "Loading widgets...");
  await createConsole();
  splashWindow.webContents.send("onload", "Loading workspace...");
  mainWindow.loadFile("index.html");
  loadWindowBounds();
}

let colorWindow;

ipcMain.on("devconsole-ready", () => {
  if (!consoleWindow || consoleWindow.isDestroyed()) return;
  while (_pendingConsoleLogs.length) {
    const item = _pendingConsoleLogs.shift();
    consoleWindow.webContents.send(item.channel, item.payload);
  }
});

ipcMain.on("renderer-log", (event, payload) => {
  if (consoleWindow && !consoleWindow.isDestroyed() && !consoleWindow.webContents.isLoading()) {
    consoleWindow.webContents.send("renderer-log", payload);
  } else {
    _pendingConsoleLogs.push({ channel: "renderer-log", payload });
    if (_pendingConsoleLogs.length > 200) _pendingConsoleLogs.shift();
  }

  if (payload.event == "clear") {
    console.clear();
  }
});

function createColorWindow() {
  return new Promise((resolve) => {
    colorWindow = new BrowserWindow({
      title: "Dialogs - Color Picker",
      width: 640,
      minWidth: 640,
      maxWidth: 640,
      height: 480,
      minHeight: 480,
      maxHeight: 480,
      parent: mainWindow, // Make it a child of mainWindow
      modal: true, // This blocks interaction with mainWindow
      show: false,
      alwaysOnTop: false,
      resizable: true, // ✅ can resize
      maximizable: false, // 🚫 no maximize button
      minimizable: false,
      skipTaskbar: false,
      closable: true,
      icon: path.join(__dirname, "icon.png"),
      skipTaskbar: true,
      autoHideMenuBar: true, // 🪄 This hides the menu bar!

      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        nodeIntegration: true,
        contextIsolation: false,
        devTools: !app.isPackaged,
      },
    });
    ["maximize"].forEach((evt) => {
      colorWindow.on(evt, (e) => {
        e.preventDefault();
      });
    });

    colorWindow.webContents.on("render-process-gone", (event, details) => {
      console.error("⚠️ Renderer process gone!", details);
      colorWindow.destroy(); // Destroy the main window to prevent further issues
      colorWindow = null;
    });

    colorWindow.on("close", (e) => {
      e.preventDefault();
      colorWindow.destroy(); // Destroy the main window to prevent further issues
      colorWindow = null;
    });

    colorWindow.loadFile("colorpicker.html");
    colorWindow.webContents.once("did-finish-load", () => {
      colorWindow.show();
      resolve();
    });
  });
}

ipcMain.on("color-selected", (event, color) => {
  colorWindow.destroy();
  colorWindow = null;
  mainWindow.webContents.send("apply-color", color);
});

ipcMain.on("colorpicker-close", (event) => {
  colorWindow.destroy();
  colorWindow = null;
});

ipcMain.on("open-color-dialog", async (event, currentColor) => {
  await createColorWindow();
  colorWindow.webContents.send("current-color", currentColor);
});

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit(); // Another instance is already running
} else {
  let firstFile;

  app.on("ready", () => {
    // First instance
    const listArg = process.argv.slice(1); // argv for first instance
    console.log(listArg);
    firstFile = listArg;
  });

  app.on("second-instance", (event, argv, workingDirectory) => {
    const listArg = Array.isArray(argv) ? argv.slice(1) : [argv];
    fileExecute(listArg);

    if (!mainWindow) return;

    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus(); // sets focus
  });

  app.whenReady().then(async () => {
    if (process.platform === "darwin") menu.unshift({ role: "appMenu" });

    createWindow();

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      // 🟢 FILE LINK
      if (url.startsWith("file://")) {
        const filePath = fileURLToPath(url);
        handleFile(filePath); // sync trigger is OK
        return { action: "deny" };
      }

      // 🟡 HTTP / HTTPS LINK
      if (url.startsWith("http://") || url.startsWith("https://")) {
        // Run async logic AFTER denying the popup
        setImmediate(async () => {
          shell.openExternal(url);
        });
        return { action: "deny" };
      }

      return { action: "deny" };
    });

    mainWindow.webContents.once("did-finish-load", async () => {
      splashWindowClose = true;

      // restore the user's custom library on launch
      if (settings.libraryPath && fs.existsSync(settings.libraryPath)) {
        mainWindow.webContents.send("library-setup", settings.libraryPath);
      } else {
        mainWindow.webContents.send("library-setup");
      }

      setTimeout(() => {
        splashWindow.destroy();

        if (settings.monitorOpen) openMonitor();

        const file = firstFile.find(
          (arg) => typeof arg === "string" && detectFileSupport(arg),
        );

        if (file) {
          handleFile(file);
        } else {
          mainWindow.webContents.send("openprevious");
        }

        if (settings.firsttime) {
          createWelcome();
        }
      }, 3500);

      const gpuInfo = await app.getGPUInfo("basic");
      const hasGPU =
        gpuInfo && gpuInfo.auxAttributes && gpuInfo.auxAttributes.glRenderer;

      // Send status to renderer
      mainWindow.webContents.send("gpu-acceleration-support", !!hasGPU);
    });

    await createSplash();

        ipcMain.handle(
      "confirm-save",
      async () =>
        ["Save", "Don't save", "Cancel"][
          (
            await dialog.showMessageBox(mainWindow, {
              type: "question",
              message: "Save changes to this project?",
              detail: "Unsaved changes will be lost.",
              buttons: ["Save", "Don't save", "Cancel"],
              cancelId: 2,
            })
          ).response
        ],
    );

    currentMenu = Menu.buildFromTemplate(menu);
    mainWindow.setMenu(currentMenu);
  });
}

global.isMenuLocked = () => exporting || loadingBusy;
global.rebuildMenu = () => applyMenuLock();
require("./recent")(menu, () => mainWindow);

ipcMain.handle("open", (e, o) => dialog.showOpenDialog(mainWindow, o));
ipcMain.handle("save", (e, o) => dialog.showSaveDialog(mainWindow, o));
let settingsWin = null;
ipcMain.on("open-settings", () => {
  if (settingsWin) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 800,
    height: 600,
    minWidth: 800,
    minHeight: 600,
    maxWidth: 800,
    maxHeight: 600,
    modal: true,
    parent: mainWindow,
    title: "Settings",
    icon: "icon.png",
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
    show: false,
  });
  settingsWin.removeMenu();
  settingsWin.loadFile("settings-window.html");
  settingsWin.on("closed", () => (settingsWin = null));

  settingsWin.once("ready-to-show", () => {
    settingsWin.show();
  });

  settingsWin.webContents.on("did-finish-load", () => {
    settingsWin.show();
  });
});
ipcMain.on("theme", (e, theme) => (nativeTheme.themeSource = theme));
ipcMain.on("settings-changed", () =>
  mainWindow.webContents.send("settings-changed"),
);

// ---- Separate Piano Roll Window ----
let pianoRollWin = null;
ipcMain.on("open-piano-roll", (_e, payload) => {
  if (pianoRollWin && !pianoRollWin.isDestroyed()) {
    pianoRollWin.focus();
    pianoRollWin.webContents.send("piano-roll-data", payload);
    return;
  }
  pianoRollWin = new BrowserWindow({
    title: "Piano Roll",
    width: 1080,
    height: 700,
    minWidth: 760,
    minHeight: 480,
    icon: path.join(__dirname, "icon.png"),
    parent: mainWindow,
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
    show: false,
  });
  pianoRollWin.removeMenu();
  pianoRollWin.loadFile("piano-roll.html");
  pianoRollWin.on("closed", () => (pianoRollWin = null));
  pianoRollWin.webContents.once("did-finish-load", () => {
    pianoRollWin.webContents.send("piano-roll-data", payload);
    pianoRollWin.show();
  });
});
ipcMain.on("piano-roll-save", (_e, payload) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("piano-roll-save", payload);
  }
});
ipcMain.on("piano-roll-preview", (_e, payload) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("piano-roll-preview", payload);
  }
});
ipcMain.on("piano-roll-transport", (_e, cmd) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("menu", cmd);
  }
});

// ---- External Video Picture-in-Picture Window ----
let videoPipWin = null;
ipcMain.on("video-pip-open", (_e, show) => {
  if (show === false) {
    if (videoPipWin && !videoPipWin.isDestroyed()) videoPipWin.hide();
    return;
  }
  if (videoPipWin && !videoPipWin.isDestroyed()) {
    videoPipWin.show();
    videoPipWin.focus();
    return;
  }
  videoPipWin = new BrowserWindow({
    title: "Video Preview",
    width: 480,
    height: 300,
    minWidth: 260,
    minHeight: 180,
    alwaysOnTop: true,
    icon: path.join(__dirname, "icon.png"),
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
    show: false,
  });
  videoPipWin.removeMenu();
  videoPipWin.loadFile("video-pip.html");
  videoPipWin.on("closed", () => {
    videoPipWin = null;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("video-pip-closed");
  });
  videoPipWin.webContents.once("did-finish-load", () => {
    videoPipWin.show();
  });
});
ipcMain.on("video-pip-sync", (_e, payload) => {
  if (videoPipWin && !videoPipWin.isDestroyed() && videoPipWin.isVisible()) {
    videoPipWin.webContents.send("video-pip-sync", payload);
  }
});

app.on("window-all-closed", () => app.quit());

// block reload and navigation in every window
app.on("web-contents-created", (event, contents) => {
  contents.on("will-navigate", (e) => e.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("before-input-event", (e, input) => {
    const key = input.key.toLowerCase();
    if (
      input.type === "keyDown" &&
      (key === "f5" || ((input.control || input.meta) && key === "r"))
    )
      e.preventDefault();
  });
});

// menus and closing are locked while an export or project load runs
function applyMenuLock() {
  const locked = exporting || loadingBusy;
  const reason = exporting ? "Export in progress…" : "Loading project…";
  const viewMenu = menu.find((m) => m.label === "View");
  const templateItem = viewMenu?.submenu?.find((i) => i.id === "showConsole");
  if (templateItem) templateItem.checked = consoleVisible;
  const template = locked
    ? menu.map((m) => ({
        label: m.label || " ",
        submenu: [{ label: reason, enabled: false }],
      }))
    : menu;
  const built = Menu.buildFromTemplate(template);
  currentMenu = built;
  Menu.setApplicationMenu(built);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setMenu(built);
}
ipcMain.on("exporting", (event, busy) => {
  exporting = !!busy;
  applyMenuLock();
});
ipcMain.on("busy", (event, busy) => {
  loadingBusy = !!busy;
  applyMenuLock();
});
