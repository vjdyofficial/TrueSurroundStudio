const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: "#171922",
    title: "TrueSurround Studio",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile("index.html");
}

app.whenReady().then(() => {
  ipcMain.handle("audio:open", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Import audio",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Audio", extensions: ["wav", "mp3", "flac", "ogg", "m4a", "aac", "aiff", "opus"] },
        { name: "All files", extensions: ["*"] }
      ]
    });
    if (result.canceled) return [];
    return Promise.all(result.filePaths.map(async filePath => ({
      name: path.basename(filePath),
      path: filePath,
      data: (await fs.readFile(filePath)).toString("base64")
    })));
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
