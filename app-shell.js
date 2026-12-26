// reused from TrueScene Studio's main.js: window guard, About, restart, pin, exit prompt
const { app, BrowserWindow, dialog } = require('electron');

function guardUtilityWindow(win) {
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('will-redirect', e => e.preventDefault());
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    if (key === 'f5' || ((input.control || input.meta) && key === 'r')) e.preventDefault();
  });
}

function openAbout(parent) {
  const win = new BrowserWindow({ width: 400, height: 260, parent, modal: true, resizable: false,
    minimizable: false, maximizable: false, show: false, title: 'About',
    webPreferences: { nodeIntegration: true, contextIsolation: false } });
  guardUtilityWindow(win);
  win.once('ready-to-show', () => win.show());
  win.loadFile('about.html');
}

// asks before closing when there are unsaved changes
function confirmClose(win) {
  let leaving = false, asking = false;
  const run = code => win.webContents.executeJavaScript(code);
  const quit = restart => { leaving = true; if (restart) app.relaunch(); app.exit(0); };
  win.on('close', async e => {
    if (leaving) return;
    e.preventDefault();
    if (asking) return;
    asking = true;
    try {
      if (!(await run('isDirty()'))) return quit();
      const { response } = await dialog.showMessageBox(win, { type: 'question', title: 'Digital TrueSurround Studio',
        message: 'Save your changes?', detail: 'This project has unsaved changes.',
        buttons: ['Cancel', 'Exit without saving', 'Save and exit', 'Save and restart'], defaultId: 2, cancelId: 0 });
      if (response === 1) quit();
      else if (response > 1 && await run('save(false).then(() => !isDirty())')) quit(response === 3);
    } finally { asking = false; }
  });
}

async function restartApp(win) {
  const { response } = await dialog.showMessageBox(win, { type: 'question', buttons: ['Cancel', 'Restart'], cancelId: 0,
    title: 'Digital TrueSurround Studio', message: 'Restart the application?', detail: 'Unsaved changes will be lost.' });
  if (response === 1) { app.relaunch(); app.exit(0); }
}

module.exports = { guardUtilityWindow, openAbout, confirmClose, restartApp };
