import { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, Menu, clipboard } from 'electron';
import { Worker } from 'node:worker_threads';
import path from 'node:path';
import { setupUpdater } from './updater.js';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ui = path.join(here, '..', 'dist');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// ---- worker RPC ---------------------------------------------------------------------------------

const worker = new Worker(new URL('./worker.js', import.meta.url));
const calls = new Map();
let nextId = 0;
worker.on('message', m => {
  if (m.progress) { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('progress', m.progress); return; }
  const done = calls.get(m.id);
  calls.delete(m.id);
  done?.(m);
});
worker.on('error', e => {
  for (const done of calls.values()) done({ ok: false, error: 'Tiến trình nền gặp lỗi, hãy mở lại ứng dụng: ' + e.message });
  calls.clear();
});
const call = (method, args, token) => new Promise(res => { const id = ++nextId; calls.set(id, res); worker.postMessage({ id, method, args, token }); });

ipcMain.handle('core', (_e, method, args, token) => call(method, args, token));
ipcMain.on('cancel', (_e, token) => worker.postMessage({ cancel: token }));

// ---- dialogs and shell --------------------------------------------------------------------------

const win = e => BrowserWindow.fromWebContents(e.sender);
ipcMain.handle('pick', async (e, kind, defaultPath) => {
  const r = await dialog.showOpenDialog(win(e), { defaultPath: defaultPath || undefined, properties: [kind === 'folder' ? 'openDirectory' : 'openFile'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('saveAs', async (e, defaultPath, filters) => {
  const r = await dialog.showSaveDialog(win(e), { defaultPath, filters });
  return r.canceled ? null : r.filePath;
});
ipcMain.handle('trash', async (_e, paths) => {
  const errors = [];
  for (const p of paths) await shell.trashItem(path.normalize(p)).catch(err => errors.push(`${p}: ${err.message}`));
  return { errors };
});
ipcMain.handle('reveal', (_e, p) => shell.showItemInFolder(path.normalize(p)));
ipcMain.handle('clipboard', (_e, text) => text === undefined ? clipboard.readText() : clipboard.writeText(text));

// ---- window -------------------------------------------------------------------------------------

/** Paths given on the command line, resolved against the caller's folder. */
function cliPaths(argv, cwd) {
  return argv.slice(app.isPackaged ? 1 : 2).filter(a => !a.startsWith('-')).map(a => path.resolve(cwd, a));
}

function createWindow(paths) {
  const w = new BrowserWindow({
    width: 1360, height: 860, minWidth: 820, minHeight: 520, show: false,
    icon: path.join(ui, 'icon.png'), backgroundColor: '#f4f5f1',
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  w.once('ready-to-show', () => w.show());
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', e => e.preventDefault());
  w.webContents.once('did-finish-load', () => { if (paths.length) w.webContents.send('open', paths); });
  // The page vetoes closing while there are unsaved edits; ask here because beforeunload shows no dialog.
  w.webContents.on('will-prevent-unload', e => {
    const n = dialog.showMessageBoxSync(w, { type: 'warning', buttons: ['Thoát, bỏ thay đổi', 'Ở lại'], defaultId: 1, cancelId: 1, message: 'Còn thay đổi chưa lưu.', title: 'SoiDiff' });
    if (n === 0) e.preventDefault();
  });
  w.loadURL('app://ui/index.html');
}

// --wait keeps this process alive until its window closes (needed by git difftool / mergetool),
// so it can't hand over to a running instance and gets its own profile folder.
const standalone = process.argv.includes('--wait');
if (standalone) app.setPath('userData', app.getPath('userData') + '-git');

if (!standalone && !app.requestSingleInstanceLock({ cwd: process.cwd(), argv: process.argv })) app.quit();
else {
  app.on('second-instance', (_e, _argv, _cwd, data) => {
    const paths = cliPaths(data.argv, data.cwd), w = BrowserWindow.getAllWindows()[0];
    if (!w) return createWindow(paths);
    if (w.isMinimized()) w.restore();
    w.focus();
    if (paths.length) w.webContents.send('open', paths);
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    protocol.handle('app', req => {
      const file = path.normalize(path.join(ui, decodeURIComponent(new URL(req.url).pathname)));
      if (!file.startsWith(ui + path.sep)) return new Response('', { status: 403 });
      return net.fetch(pathToFileURL(file).toString());
    });
    setupUpdater();
    createWindow(cliPaths(process.argv, process.cwd()));
  });
  let cleaned = false;
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', e => {
    if (cleaned) return;
    e.preventDefault();
    cleaned = true;
    Promise.race([call('cleanup', []), new Promise(r => setTimeout(r, 3000))]).then(() => app.quit());
  });
}
