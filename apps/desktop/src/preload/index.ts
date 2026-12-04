import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '@givetron/protocol';
const api: DesktopApi = {
  state: () => ipcRenderer.invoke('share:state'),
  chooseFolder: () => ipcRenderer.invoke('share:choose'),
  save: (port, folder) => ipcRenderer.invoke('share:save', port, folder),
  start: () => ipcRenderer.invoke('share:start'),
  stop: () => ipcRenderer.invoke('share:stop'),
};
contextBridge.exposeInMainWorld('givetron', api);
