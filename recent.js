// File > Open Recent (main process)
const { app, ipcMain, Menu } = require('electron');
const fs = require('fs'), path = require('path');

module.exports = (menu, getWindow) => {
  const store = path.join(app.getPath('userData'), 'recent.json');
  let list = [];
  try { list = JSON.parse(fs.readFileSync(store, 'utf8')); } catch {}
  const file = menu.find(m => /file/i.test(m.label || '')) || menu[0];
  const recent = { label: 'Open Recent', submenu: [] };
  file.submenu.splice(1, 0, recent);
  const rebuild = () => {
    list = list.filter(f => fs.existsSync(f)).slice(0, 10);
    recent.submenu = list.length
      ? [...list.map(f => ({ label: path.basename(f), sublabel: f, toolTip: f, click: () => getWindow().webContents.send('file', f) })),
        { type: 'separator' }, { label: 'Clear Recent', click: () => { list = []; app.clearRecentDocuments(); rebuild(); } }]
      : [{ label: 'No recent projects', enabled: false }];
    fs.writeFileSync(store, JSON.stringify(list));
    if (!global.isMenuLocked?.()) {
      if (global.rebuildMenu) global.rebuildMenu();
      else Menu.setApplicationMenu(Menu.buildFromTemplate(menu));
    }
  };
  ipcMain.on('recent-add', (e, f) => { list = [f, ...list.filter(x => x !== f)]; app.addRecentDocument(f); rebuild(); });
  app.whenReady().then(() => setImmediate(rebuild));
};
