import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '@givetron/protocol';
const api: DesktopApi = {
  onState: (callback) => {
    const update = (_event: Electron.IpcRendererEvent, value: Parameters<typeof callback>[0]) =>
      callback(value);
    ipcRenderer.on('share:changed', update);
    return () => {
      ipcRenderer.off('share:changed', update);
    };
  },
  reset: () => ipcRenderer.invoke('share:reset'),
  state: () => ipcRenderer.invoke('share:state'),
  chooseFolder: () => ipcRenderer.invoke('share:choose'),
  save: (port, folder) => ipcRenderer.invoke('share:save', port, folder),
  start: () => ipcRenderer.invoke('share:start'),
  stop: () => ipcRenderer.invoke('share:stop'),
};
contextBridge.exposeInMainWorld('givetron', api);
