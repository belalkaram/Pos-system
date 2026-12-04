'use strict';
// Role normalisation + IPC channel policy (main process). Pure, testable.

const ROLES = ['admin', 'manager', 'accountant', 'cashier', 'chef'];
const ROLE_MAP = {
  'كاشير': 'cashier', 'محاسب': 'accountant', 'مدير': 'manager', 'شيف': 'chef', 'مدير النظام': 'admin',
  cashier: 'cashier', accountant: 'accountant', manager: 'manager', chef: 'chef', admin: 'admin',
};

/** Unknown roles collapse to the least-privileged business role. */
function normalizeRole(raw) {
  return ROLE_MAP[String(raw || '').trim().toLowerCase()] || ROLE_MAP[String(raw || '').trim()] || 'cashier';
}

// Policy: 'public' = no session needed, 'auth' = any logged-in user, array = those roles only.
const CHANNEL_POLICY = {
  'auth-status': 'public',
  'auth-setup': 'public',
  'auth-login': 'public',
  'auth-session': 'public',
  'auth-logout': 'public',
  'auth-change-password': 'auth',
  'auth-set-user-password': ['admin'],
  'auth-rename-user': ['admin'],
  'auth-set-admin-credentials': ['admin'],
  'db-read': 'auth',
  'db-write': 'auth',
  'get-app-path': 'auth',
  'open-data-folder': ['admin'],
  'backup-create': ['admin'],
  'backup-export': ['admin'],
  'backup-restore': ['admin'],
};
// Channels added later fall back to the prefix rule; anything else is denied.
const PREFIX_POLICY = [
  { prefix: 'backup-', policy: ['admin'] },
  { prefix: 'db-', policy: 'auth' },
  { prefix: 'auth-', policy: 'auth' },
];

function policyFor(channel) {
  if (Object.prototype.hasOwnProperty.call(CHANNEL_POLICY, channel)) return CHANNEL_POLICY[channel];
  const hit = PREFIX_POLICY.find((p) => String(channel).startsWith(p.prefix));
  return hit ? hit.policy : null;
}

/** @returns {{ok:true}|{ok:false,code:string}} */
function authorize(channel, session) {
  const policy = policyFor(channel);
  if (policy === null) return { ok: false, code: 'UNKNOWN_CHANNEL' };
  if (policy === 'public') return { ok: true };
  if (!session) return { ok: false, code: 'UNAUTHENTICATED' };
  if (policy === 'auth') return { ok: true };
  return policy.includes(session.role) ? { ok: true } : { ok: false, code: 'FORBIDDEN' };
}

module.exports = { ROLES, normalizeRole, CHANNEL_POLICY, policyFor, authorize };
