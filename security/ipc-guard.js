'use strict';
// Wraps ipcMain.handle so EVERY handler (including ones registered by other
// modules) is authorised against the main-process session.
const { authorize } = require('./roles');
const { stripCredentials } = require('./sanitize');

function isTrustedUrl(url, isDev) {
  if (typeof url !== 'string') return false;
  if (isDev) return /^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(url) || url.startsWith('file://');
  return url.startsWith('file://');
}

function installIpcGuard(ipcMain, { getSession, isDev = false, log = () => {}, trustedWebContents = () => true }) {
  const original = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, handler) => original(channel, async (event, ...args) => {
    const url = event && event.senderFrame && event.senderFrame.url;
    if (!trustedWebContents(event && event.sender) || !isTrustedUrl(url, isDev)) {
      log(`IPC denied (untrusted sender) ${channel}`);
      throw new Error('FORBIDDEN');
    }
    const decision = authorize(channel, getSession());
    if (!decision.ok) {
      log(`IPC denied ${channel}: ${decision.code}`);
      throw new Error(decision.code);
    }
    if (channel === 'db-write' && args.length) args = [stripCredentials(args[0]), ...args.slice(1)];
    const result = await handler(event, ...args);
    return channel === 'db-read' ? stripCredentials(result) : result;
  });
}

module.exports = { installIpcGuard, isTrustedUrl };
