// splash window and file opening, adapted from TrueScene Studio
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'), path = require('path');
const SUPPORTED = /\.(truesrs|wav|mp3|flac|ogg|m4a|mid|midi|webm|aac|opus|aiff|aif|aifc|caf|alac|wma|mp4|3gp|amr|ac3)$/i;
let win = null, splash = null, ready = false;
const pending = [];

function handleFile(file) {
  if (ready) win.webContents.send('file', file);
  else pending.push(file);
}
function fileExecute(args, cwd = process.cwd()) {
  for (const arg of args) {
    if (typeof arg !== 'string' || !SUPPORTED.test(arg)) continue;
    const file = path.resolve(cwd, arg);
    if (fs.existsSync(file)) handleFile(file);
  }
}

if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', (e, argv, cwd) => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  fileExecute(argv.slice(1), cwd);
});
app.on('open-file', (e, file) => { e.preventDefault(); handleFile(file); }); // macOS
fileExecute(process.argv.slice(1));

exports.attach = main => {
  win = main;
  splash = new BrowserWindow({ width: 480, height: 260, frame: false, resizable: false, backgroundColor: '#1e2024' });
  splash.loadFile('splash.html');
  const done = () => {
    if (!splash) return;
    splash.destroy(); splash = null; win.show();
  };
  const fallback = setTimeout(done, 15000); // never stay stuck on the splash
  ipcMain.on('renderer-ready', () => {
    clearTimeout(fallback); done(); ready = true;
    pending.splice(0).forEach(handleFile);
  });
};
