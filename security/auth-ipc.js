'use strict';
// Registers auth-* IPC handlers (authorisation itself is enforced by ipc-guard).
function registerAuthIpc(ipcMain, auth) {
  ipcMain.handle('auth-status', async () => { await auth.migrateLegacy(); return { needsSetup: auth.needsSetup() }; });
  ipcMain.handle('auth-setup', (e, p) => auth.setup(p || {}));
  ipcMain.handle('auth-login', (e, p) => auth.login(p || {}));
  ipcMain.handle('auth-session', () => ({ session: auth.getSession() }));
  ipcMain.handle('auth-logout', () => auth.logout());
  ipcMain.handle('auth-change-password', (e, p) => auth.changePassword(p || {}));
  ipcMain.handle('auth-set-user-password', (e, p) => auth.setUserPassword(p || {}));
  ipcMain.handle('auth-rename-user', (e, p) => auth.renameUser(p || {}));
  ipcMain.handle('auth-set-admin-credentials', (e, p) => auth.setAdminCredentials(p || {}));
}
module.exports = { registerAuthIpc };
