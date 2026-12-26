const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  Menu,
  nativeTheme,
} = require("electron");
let win;
// accelerators are shown as tips only; renderer.js handles the keys
const item = (label, accelerator, id) => ({
  label,
  accelerator,
  registerAccelerator: false,
  click: () => win.webContents.send("menu", id),
});
const sep = { type: "separator" };
const menu = [
  {
    label: "File",
    submenu: [
      item("Open Project…", "CmdOrCtrl+O", "open"),
      item("Save", "CmdOrCtrl+S", "save"),
      item("Save As…", "CmdOrCtrl+Shift+S", "saveas"),
      sep,
      item("Import Audio…", "CmdOrCtrl+I", "audio"),
      item("Import MIDI…", "CmdOrCtrl+M", "midi"),
      item("Export…", "CmdOrCtrl+E", "export"),
      sep,
      item("Settings…", "CmdOrCtrl+,", "settings"),
      sep,
      { role: "quit" },
    ],
  },
  {
    label: "Edit",
    submenu: [
      item("Add Track", "CmdOrCtrl+T", "add"),
      item("Copy", "CmdOrCtrl+C", "copy"),
      item("Paste", "CmdOrCtrl+V", "paste"),
      item("Split Clip", "S", "split"),
      item("Delete Clip", "Delete", "del"),
    ],
  },
  {
    label: "Transport",
    submenu: [
      item("Play / Pause", "Space", "toggle"),
      item("Stop", "Enter", "stop"),
      item("Record", "R", "record"),
    ],
  },
  {
    label: "View",
    submenu: [
      item("Zoom In", "CmdOrCtrl+=", "zin"),
      item("Zoom Out", "CmdOrCtrl+-", "zout"),
      item("Toggle Snap", "N", "snap"),
      sep,
      { role: "toggleDevTools" },
    ],
  },
];



app.whenReady().then(() => {
  if (process.platform === "darwin") menu.unshift({ role: "appMenu" });
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
  win = new BrowserWindow({
    title: "Digital TrueSurround Studio",
    width: 1280,
    height: 760,
    icon: "icon.png",
    backgroundColor: "#1e2024",
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  win.loadFile("index.html");
});
ipcMain.handle("open", (e, o) => dialog.showOpenDialog(win, o));
ipcMain.handle("save", (e, o) => dialog.showSaveDialog(win, o));
let settingsWin = null;
ipcMain.on("open-settings", () => {
  if (settingsWin) return settingsWin.focus();
  settingsWin = new BrowserWindow({
    width: 460,
    height: 400,
    parent: win,
    title: "Settings",
    icon: "icon.png",
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  settingsWin.removeMenu();
  settingsWin.loadFile("settings-window.html");
  settingsWin.on("closed", () => (settingsWin = null));
});
ipcMain.on("theme", (e, theme) => (nativeTheme.themeSource = theme));
ipcMain.on("settings-changed", () => win.webContents.send("settings-changed"));
app.on("window-all-closed", () => app.quit());
