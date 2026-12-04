'use strict';
// Strip credentials from data crossing the IPC boundary so plaintext passwords
// never reach the renderer and are erased from SQLite on the next save.

function stripEmployee(e) {
  if (!e || typeof e !== 'object') return e;
  const out = { ...e };
  if ('password' in out) out.password = '';
  if ('passwordEncrypted' in out) out.passwordEncrypted = '';
  return out;
}
function stripSettings(s) {
  if (!s || typeof s !== 'object') return s;
  const out = { ...s };
  if ('adminPassword' in out) out.adminPassword = '';
  if ('adminPasswordEncrypted' in out) out.adminPasswordEncrypted = '';
  return out;
}
function stripCredentials(data) {
  if (!data || typeof data !== 'object') return data;
  const out = { ...data };
  if (Array.isArray(out.employees)) out.employees = out.employees.map(stripEmployee);
  if (out.settings) out.settings = stripSettings(out.settings);
  return out;
}
module.exports = { stripCredentials, stripEmployee, stripSettings };
