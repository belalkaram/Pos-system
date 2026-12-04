// Sandboxed preload: exposes a minimal, whitelisted bridge. No Node APIs reach the page.
const { contextBridge, ipcRenderer } = require('electron');

// Keep in sync with security/roles.js (a unit test checks every policy channel matches).
const ALLOWED_CHANNEL = /^(db|backup|auth)-[a-z0-9-]+$|^(get-app-path|open-data-folder)$/;

contextBridge.exposeInMainWorld('ipcRenderer', {
  invoke(channel, ...args) {
    if (typeof channel !== 'string' || !ALLOWED_CHANNEL.test(channel)) {
      return Promise.reject(new Error('IPC channel not allowed: ' + channel));
    }
    return ipcRenderer.invoke(channel, ...args);
  },
});
contextBridge.exposeInMainWorld('posEnv', { isElectron: true, platform: process.platform });
