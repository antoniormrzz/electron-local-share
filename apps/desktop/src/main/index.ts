import { Pairings } from './pairings.ts';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DesktopState } from '@givetron/protocol';
import { startShare } from './share';
import { loadSettings, saveSettings, validPort } from './settings';

const rendererUrl = MAIN_WINDOW_VITE_DEV_SERVER_URL
  ? new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL).href
  : pathToFileURL(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`)).href;
let window: BrowserWindow;
let tray: Tray;
let state: DesktopState;
let listener: Awaited<ReturnType<typeof startShare>> | undefined;
let pendingFolder: string | undefined;
let pairs: Pairings;
function publish() {
  if (listener) state.pairingUrl = listener.pairingUrl;
  else delete state.pairingUrl;
  if (window && !window.isDestroyed()) window.webContents.send('share:changed', state);
}
let quitting = false;
let queue = Promise.resolve();

function handle(channel: string, fn: (...args: unknown[]) => unknown) {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (
      quitting ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      event.senderFrame.url.split('#')[0] !== rendererUrl
    )
      throw new Error('Unavailable request.');
    // A native picker can stay open until its parent closes. Quit only waits for
    // operations that mutate the saved preferences or listening server.
    if (channel === 'share:choose') return fn(...args);
    const result = queue.then(() => fn(...args));
    queue = result.then(
      () => {},
      () => {},
    );
    return result;
  });
}

function showWindow() {
  window.show();
  window.focus();
}
function requireStopped() {
  if (listener) throw new Error('Stop sharing before editing Settings.');
}
async function stop() {
  if (listener) await listener.stop();
  listener = undefined;
  state.url = null;
  publish();
  return state;
}

app
  .whenReady()
  .then(async () => {
    const userData = app.getPath('userData');
    pairs = new Pairings(userData);
    state = await loadSettings(userData, app.getPath('appData'), app.getPath('home'));
    const remote = app.isPackaged
      ? path.join(process.resourcesPath, 'remote')
      : path.resolve(app.getAppPath(), '../remote/dist');
    const icon = app.isPackaged
      ? path.join(process.resourcesPath, 'tray.png')
      : path.join(app.getAppPath(), 'assets/tray.png');
    window = new BrowserWindow({
      width: 848,
      height: 640,
      minWidth: 520,
      minHeight: 500,
      title: 'Givetron',
      backgroundColor: '#181b16',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    window.removeMenu();
    window.webContents.on('will-navigate', (event, url) => {
      if (url !== rendererUrl) event.preventDefault();
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (['https://github.com/antoniormrzz', 'mailto:sepehralizade@live.com'].includes(url))
        void shell.openExternal(url);
      return { action: 'deny' };
    });
    window.on('close', (event) => {
      if (!quitting) {
        event.preventDefault();
        window.hide();
      }
    });
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 20, height: 20 }));
    tray.setToolTip('Givetron');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Givetron', click: showWindow },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() },
      ]),
    );
    tray.on('click', showWindow);
    app.on('activate', showWindow);
    handle('share:reset', () => {
      if (listener) listener.reset();
      else pairs.reset();
      return state;
    });
    handle('share:state', () => state);
    handle('share:choose', async () => {
      requireStopped();
      const choice = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
      if (choice.canceled) return null;
      pendingFolder = choice.filePaths[0];
      return pendingFolder ?? null;
    });
    handle('share:save', async (port, folder) => {
      requireStopped();
      if (!validPort(port)) throw new Error('Choose a port between 1 and 65535.');
      if (
        typeof folder !== 'string' ||
        !path.isAbsolute(folder) ||
        (pendingFolder !== folder && state.settings.folder !== folder)
      )
        throw new Error('Choose a folder with the folder picker.');
      try {
        if (!(await lstat(folder)).isDirectory()) throw new Error();
        await readdir(folder);
      } catch {
        throw new Error('Folder is unavailable. Choose a readable folder.');
      }
      await saveSettings(userData, { port, folder });
      state = { settings: { port, folder }, url: null, issue: null };
      pendingFolder = undefined;
      return state;
    });
    handle('share:start', async () => {
      if (listener || state.issue) return state;
      try {
        listener = await startShare(
          state.settings.folder,
          state.settings.port,
          remote,
          undefined,
          pairs,
          publish,
        );
        state.url = listener.url;
        publish();
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EADDRINUSE')
          throw new Error('Port is in use. Close the other app or change the port in Settings.');
        if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(code ?? ''))
          throw new Error('Sharing could not start. Check folder access and port in Settings.');
        throw error;
      }
      return state;
    });
    handle('share:stop', stop);
    await window.loadURL(rendererUrl);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
app.on('before-quit', (event) => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  void queue
    .then(async () => {
      if (listener) await stop();
    })
    .finally(() => app.quit());
});
