// Ponte segura entre as telas (HTML) e o processo principal do app.
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const fn = (_e, data) => cb(data);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('casal', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  onSettings: on('settings:changed'),

  authStatus: () => ipcRenderer.invoke('auth:status'),
  authSession: () => ipcRenderer.invoke('auth:session'),
  authRefresh: () => ipcRenderer.invoke('auth:refresh'),
  authStart: () => ipcRenderer.invoke('auth:start'),
  authWait: () => ipcRenderer.invoke('auth:wait'),
  authCancel: () => ipcRenderer.invoke('auth:cancel'),
  authLogout: () => ipcRenderer.invoke('auth:logout'),
  onAuth: on('auth:changed'),

  kickLookup: (force) => ipcRenderer.invoke('kick:lookup', force),
  kickPusher: () => ipcRenderer.invoke('kick:pusher'),
  kickAuthStatus: () => ipcRenderer.invoke('kickauth:status'),
  kickLogin: () => ipcRenderer.invoke('kickauth:login'),
  kickLoginCancel: () => ipcRenderer.invoke('kickauth:cancel'),
  kickLogout: () => ipcRenderer.invoke('kickauth:logout'),
  onKickAuth: on('kickauth:changed'),
  kickApi: (method, p, body) => ipcRenderer.invoke('kick:api', method, p, body),
  kickUserId: (username) => ipcRenderer.invoke('kick:userId', username),

  toggleLock: () => ipcRenderer.invoke('win:toggleLock'),
  isLocked: () => ipcRenderer.invoke('win:isLocked'),
  onLock: on('lock:changed'),
  openSettings: () => ipcRenderer.invoke('win:openSettings'),
  closeSettings: () => ipcRenderer.invoke('win:closeSettings'),
  quit: () => ipcRenderer.invoke('win:quit'),
  getBounds: () => ipcRenderer.invoke('win:getBounds'),
  resize: (w, h) => ipcRenderer.send('win:resize', { width: w, height: h }),
  resizeEnd: () => ipcRenderer.send('win:resizeEnd'),

  version: () => ipcRenderer.invoke('app:version'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  onNotice: on('app:notice')
});
