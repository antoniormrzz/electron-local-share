import { Pairings } from './pairings.ts';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  clipboard,
  nativeImage,
  shell,
  Tray,
} from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Adapter, DesktopState } from '@givetron/protocol';
import { defaultPolicy } from '@givetron/protocol';
import { getLoginStartup, setLoginStartup } from './login-startup.ts';
import { startShare } from './share';
import { adapters, chooseAdapter, reconcileNetwork } from './network';
import { loadSettings, saveSettings, validPort } from './settings';

const rendererUrl = MAIN_WINDOW_VITE_DEV_SERVER_URL
  ? new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL).href
  : pathToFileURL(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`)).href;
let window: BrowserWindow;
let tray: Tray;
let state: DesktopState;
let listener: Awaited<ReturnType<typeof startShare>> | undefined;
let boundAdapter: Adapter | undefined;
let pendingFolder: string | undefined;
let pairs: Pairings;
let updateTray = () => {};
function publish() {
  updateTray();
  if (listener) state.pairingUrl = listener.pairingUrl;
  else delete state.pairingUrl;
  if (window && !window.isDestroyed()) window.webContents.send('share:changed', state);
}
let quitting = false;
let queue = Promise.resolve();

function enqueue(work: () => unknown) {
  const result = queue.then(work);
  queue = result.then(
    () => {},
    () => {},
  );
  return result;
}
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
    return enqueue(() => fn(...args));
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
  boundAdapter = undefined;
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
    state.login = await getLoginStartup(app).catch(() => 'unavailable' as const);
    async function refreshNetwork() {
      if (await reconcileNetwork(state, adapters(), boundAdapter, stop, userData)) publish();
      return state;
    }
    await refreshNetwork();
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
      if (url === 'https://givetron.netlify.app/') void shell.openExternal(url);
      return { action: 'deny' };
    });
    window.on('close', (event) => {
      if (!quitting) {
        event.preventDefault();
        window.hide();
      }
    });
    tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 20, height: 20 }));
    updateTray = () => {
      tray.setToolTip(listener ? 'Givetron · Sharing on' : 'Givetron · Sharing off');
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: listener ? 'Sharing on' : 'Sharing off', enabled: false },
          { label: 'Open Givetron', click: showWindow },
          {
            label: listener ? 'Stop sharing' : 'Start sharing',
            enabled: !state.issue,
            click: () => {
              void enqueue(() => (listener ? stop() : start())).catch((error) => {
                showWindow();
                void dialog.showMessageBox(window, { message: String(error.message) });
              });
            },
          },
          { type: 'separator' },
          { label: 'Quit', click: () => app.quit() },
        ]),
      );
    };
    updateTray();
    tray.on('click', showWindow);
    app.on('activate', showWindow);
    handle('share:reset', () => {
      if (listener) listener.reset();
      else pairs.reset();
      return state;
    });
    handle('share:state', refreshNetwork);
    const monitor = setInterval(() => {
      if (listener && !quitting) void enqueue(refreshNetwork).catch(console.error);
    }, 2000);
    monitor.unref();
    app.once('will-quit', () => clearInterval(monitor));
    handle('share:copy', (kind) => {
      if (!listener || (kind !== 'short' && kind !== 'pairing'))
        throw new Error('Start sharing to copy the address.');
      clipboard.writeText(kind === 'short' ? listener.url : listener.pairingUrl);
    });
    handle('share:login', async (value) => {
      if (typeof value !== 'boolean') throw new Error('Invalid login preference.');
      state.login = await setLoginStartup(app, value);
      publish();
      return state;
    });
    handle('share:policy', async (key, value) => {
      if (
        typeof key !== 'string' ||
        !Object.hasOwn(defaultPolicy, key) ||
        typeof value !== 'boolean'
      )
        throw new Error('Invalid permission.');
      const policy = { ...defaultPolicy, ...state.settings.policy, [key]: value };
      const settings = { ...state.settings, policy };
      await saveSettings(userData, settings);
      state.settings = settings;
      listener?.setPolicy(policy);
      publish();
      return state;
    });
    handle('share:choose', async () => {
      requireStopped();
      const choice = await dialog.showOpenDialog(window, { properties: ['openDirectory'] });
      if (choice.canceled) return null;
      pendingFolder = choice.filePaths[0];
      return pendingFolder ?? null;
    });
    handle('share:save', async (port, folder, adapter) => {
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
      await refreshNetwork();
      if (typeof adapter !== 'string') throw new Error('Choose an available network connection.');
      const settings = {
        ...state.settings,
        port,
        folder,
        adapter: state.adapters?.some((a) => a.name === adapter) ? adapter : '',
      };
      await saveSettings(userData, settings);
      state.settings = settings;
      state.issue = null;
      publish();
      pendingFolder = undefined;
      return state;
    });
    async function start() {
      const wasSharing = !!listener;
      await refreshNetwork();
      if (wasSharing || state.issue) return state;
      try {
        const chosen = chooseAdapter(state.settings.adapter, state.adapters);
        listener = await startShare(
          state.settings.folder,
          state.settings.port,
          remote,
          chosen.address,
          pairs,
          publish,
          state.settings.policy,
          path.join(
            app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources'),
            process.platform === 'win32' ? 'givetron-edit.exe' : 'givetron-edit',
          ),
          {
            imageWorker: path.join(
              app.isPackaged ? process.resourcesPath : app.getAppPath(),
              'image-previews/worker.cjs',
            ),
            profile: userData,
            privateDirectories: [
              userData,
              remote,
              app.isPackaged
                ? process.platform === 'darwin'
                  ? path.resolve(process.resourcesPath, '../..')
                  : path.dirname(process.execPath)
                : app.getAppPath(),
            ],
          },
        );
        boundAdapter = chosen;
        delete state.networkMessage;
        state.url = listener.url;
        publish();
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EADDRNOTAVAIL') {
          await refreshNetwork();
          throw new Error('The network changed. Start sharing again on the available connection.');
        }
        if (code === 'EADDRINUSE')
          throw new Error('Port is in use. Close the other app or change the port in Settings.');
        if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(code ?? ''))
          throw new Error('Sharing could not start. Check folder access and port in Settings.');
        throw error;
      }
      return state;
    }
    handle('share:start', start);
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
