// Updates come from this repo's GitHub Releases. Nothing is downloaded or installed until the user says so.
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import updaterPkg from 'electron-updater';

const RELEASES = 'https://github.com/nhdthnh/beyond-compare/releases/latest';

export function setupUpdater() {
  const { autoUpdater } = updaterPkg;
  // The portable exe can't replace itself, so it only points to the download page.
  const portable = !!process.env.PORTABLE_EXECUTABLE_FILE;
  let state = { status: 'idle' };
  const set = s => { state = s; for (const w of BrowserWindow.getAllWindows()) w.webContents.send('update', s); };

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = !portable;
  autoUpdater.logger = null;
  autoUpdater.on('update-available', i => set({ status: 'available', version: i.version, portable }));
  autoUpdater.on('update-not-available', () => set({ status: 'latest' }));
  autoUpdater.on('download-progress', p => set({ status: 'downloading', version: state.version, percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', i => set({ status: 'ready', version: i.version }));
  autoUpdater.on('error', e => {
    const none = /404|No published versions|latest\.yml/i.test(e.message);
    set({ status: 'error', error: none ? 'Chưa có bản phát hành nào trên GitHub.' : /net::|ENOTFOUND|ETIMEDOUT|ECONN/i.test(e.message) ? 'Không kết nối được tới GitHub.' : e.message.split('\n')[0] });
  });

  ipcMain.handle('update:info', () => ({ version: app.getVersion(), state, auto: app.isPackaged && !process.argv.includes('--wait') }));
  ipcMain.handle('update:check', async () => {
    if (!app.isPackaged) set({ status: 'error', error: 'Bản chạy từ mã nguồn không tự cập nhật.' });
    else if (!['downloading', 'ready'].includes(state.status)) {
      set({ status: 'checking' });
      await autoUpdater.checkForUpdates().catch(() => {}); // reported through the error event
    }
    return state;
  });
  ipcMain.handle('update:download', async () => {
    if (state.status !== 'available') return;
    if (portable) { shell.openExternal(RELEASES); return; }
    set({ status: 'downloading', version: state.version, percent: 0 });
    await autoUpdater.downloadUpdate().catch(() => {});
  });
  // The page only calls this once nothing is unsaved.
  ipcMain.handle('update:install', () => { if (state.status === 'ready') autoUpdater.quitAndInstall(true, true); });
}
