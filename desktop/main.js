const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron'), path = require('path'), fs = require('fs');
const cfg = () => path.join(app.getPath('userData'), 'config.json');
const load = () => { try { return JSON.parse(fs.readFileSync(cfg(), 'utf8')); } catch (e) { return {}; } };
let win;
function open(err) {
  const c = load();
  if (!win) {
    win = new BrowserWindow({ width: 1440, height: 900, title: 'IIM - IT Infra Manager', icon: path.join(__dirname, 'icon.png'), webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
    win.on('closed', () => { win = null; });
    win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
    win.webContents.on('did-fail-load', (e, code, desc, url, main) => { if (main && code !== -3) win.loadFile(path.join(__dirname, 'connect.html'), { query: { err: desc } }); });
  }
  if (c.url && !err) win.loadURL(c.url); else win.loadFile(path.join(__dirname, 'connect.html'));
}
ipcMain.handle('getUrl', () => load().url || '');
ipcMain.handle('connect', (e, url) => { url = String(url || '').trim().replace(/\/+$/, ''); if (!/^https?:\/\//i.test(url)) url = 'http://' + url; fs.writeFileSync(cfg(), JSON.stringify({ url })); open(); });
app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'IIM', submenu: [{ label: 'Change server address', click: () => open(true) }, { role: 'reload' }, { type: 'separator' }, { role: 'quit' }] },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' }] }]));
  open();
});
app.on('window-all-closed', () => app.quit());
