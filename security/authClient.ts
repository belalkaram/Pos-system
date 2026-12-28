// Renderer-side auth backends. The Electron backend is a thin IPC client (all checks
// happen in the main process). The demo backend exists ONLY for plain-browser
// hosting (Vite dev in a normal browser / Vercel preview) and is NOT secure.
import type { Employee, UserRole } from '../types';
import type { PermissionSet } from '../core/permissions/engine';

export interface AuthSession {
  username: string;
  role: UserRole;
  displayName: string;
  employee: Employee | null;
  mustChangePassword: boolean;
  /** web: permissions + enabled modules from the server (/api/me). Absent = legacy role mapping. */
  access?: { permissions: PermissionSet; modules: string[]; roles?: string[]; disabledPages?: string[]; capabilities?: string[]; isOwner?: boolean };
  /** web: the store this session belongs to */
  tenant?: { id: string; name: string; slug: string; vertical: string; posMode: string; status: string };
}
export type AuthResult =
  | { ok: true; session?: AuthSession }
  | { ok: false; code: string; reason?: string; retryAfterMs?: number };

export interface AuthBackend {
  isDemo: boolean;
  /** web app on the API server (store code + server session) */
  isWeb?: boolean;
  status(): Promise<{ needsSetup: boolean }>;
  session(): Promise<AuthSession | null>;
  login(username: string, password: string, tenant?: string): Promise<AuthResult>;
  setup(username: string, password: string): Promise<AuthResult>;
  logout(): Promise<void>;
  changePassword(oldPassword: string, newPassword: string): Promise<AuthResult>;
}

type Bridge = { invoke: (channel: string, ...args: any[]) => Promise<any>; isWeb?: boolean };
const getBridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).ipcRenderer : undefined);

export function createElectronBackend(bridge: Bridge): AuthBackend {
  return {
    isDemo: false,
    isWeb: !!bridge.isWeb,
    status: () => bridge.invoke('auth-status'),
    session: async () => (await bridge.invoke('auth-session')).session ?? null,
    login: (username, password, tenant) => bridge.invoke('auth-login', { username, password, tenant }),
    setup: (username, password) => bridge.invoke('auth-setup', { username, password }),
    logout: async () => { await bridge.invoke('auth-logout'); },
    changePassword: (oldPassword, newPassword) => bridge.invoke('auth-change-password', { oldPassword, newPassword }),
  };
}

/** Used when neither the Electron bridge nor a plain web origin is available: refuses everything. */
export function createBlockedBackend(): AuthBackend {
  const fail = async (): Promise<AuthResult> => ({ ok: false, code: 'NO_BRIDGE', reason: 'تعذر الاتصال بالنواة الآمنة للتطبيق' });
  return { isDemo: false, status: async () => ({ needsSetup: false }), session: async () => null, login: fail, setup: fail, logout: async () => {}, changePassword: fail };
}

// ---------------- DEMO MODE (browser only, insecure by design) ----------------
const DEMO_KEY = 'demo_auth_v1';
const ROLE_MAP: Record<string, UserRole> = {
  'كاشير': 'cashier', 'محاسب': 'accountant', 'مدير': 'manager', 'شيف': 'chef', 'مدير النظام': 'admin',
  cashier: 'cashier', accountant: 'accountant', manager: 'manager', chef: 'chef', admin: 'admin',
};
const toHex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('');

async function pbkdf2(password: string, saltHex: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  return toHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 120000 }, key, 256));
}
async function makeHash(password: string) {
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)).buffer);
  return `${salt}:${await pbkdf2(password, salt)}`;
}
async function checkHash(password: string, stored: string) {
  const [salt, h] = stored.split(':');
  return !!salt && (await pbkdf2(password, salt)) === h;
}
const readDemo = (): { admin?: { username: string; hash: string } } => {
  try { return JSON.parse(localStorage.getItem(DEMO_KEY) || '{}'); } catch { return {}; }
};

export function createDemoBackend(): AuthBackend {
  // web mode: the session survives a page refresh within the tab (sessionStorage), and ends when the tab closes
  const SESSION_KEY = 'web_session_v1';
  const load = (): AuthSession | null => { try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; } };
  const store = (s: AuthSession | null) => { try { if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); else sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ } };
  let session: AuthSession | null = load();
  let fails = 0; let lockedUntil = 0;
  return {
    isDemo: true,
    status: async () => ({ needsSetup: !readDemo().admin }),
    session: async () => session,
    async setup(username, password) {
      if (readDemo().admin) return { ok: false, code: 'ALREADY_SETUP' };
      if (password.length < 8) return { ok: false, code: 'WEAK_PASSWORD', reason: 'كلمة المرور يجب ألا تقل عن 8 أحرف' };
      const u = username.trim().toLowerCase() || 'admin';
      localStorage.setItem(DEMO_KEY, JSON.stringify({ admin: { username: u, hash: await makeHash(password) } }));
      session = { username: u, role: 'admin', displayName: 'مدير النظام', employee: null, mustChangePassword: false };
      store(session);
      return { ok: true, session };
    },
    async login(username, password) {
      const u = username.trim().toLowerCase();
      if (Date.now() < lockedUntil) return { ok: false, code: 'LOCKED', retryAfterMs: lockedUntil - Date.now() };
      const admin = readDemo().admin;
      if (!admin) return { ok: false, code: 'SETUP_REQUIRED' };
      let next: AuthSession | null = null;
      if (u === admin.username && (await checkHash(password, admin.hash))) {
        next = { username: u, role: 'admin', displayName: 'مدير النظام', employee: null, mustChangePassword: false };
      } else {
        try {
          const emps: Employee[] = JSON.parse(localStorage.getItem('employees') || '[]');
          const e = emps.find((x) => x.username?.toLowerCase() === u && !!x.password && x.password === password);
          if (e) next = { username: u, role: ROLE_MAP[e.role] || 'cashier', displayName: e.nameAr, employee: { ...e, password: '' }, mustChangePassword: false };
        } catch { /* ignore */ }
      }
      if (!next) {
        if (++fails >= 5) { lockedUntil = Date.now() + 5 * 60 * 1000; fails = 0; return { ok: false, code: 'LOCKED', retryAfterMs: 5 * 60 * 1000 }; }
        return { ok: false, code: 'INVALID' };
      }
      fails = 0; session = next; store(session);
      return { ok: true, session };
    },
    async logout() { session = null; store(null); },
    async changePassword(oldPassword, newPassword) {
      const d = readDemo();
      if (!d.admin || session?.role !== 'admin' || !(await checkHash(oldPassword, d.admin.hash))) return { ok: false, code: 'INVALID' };
      if (newPassword.length < 8) return { ok: false, code: 'WEAK_PASSWORD', reason: 'كلمة المرور يجب ألا تقل عن 8 أحرف' };
      d.admin.hash = await makeHash(newPassword);
      localStorage.setItem(DEMO_KEY, JSON.stringify(d));
      return { ok: true };
    },
  };
}

export function selectBackend(): AuthBackend {
  const bridge = getBridge();
  if (bridge) return createElectronBackend(bridge);
  // Demo mode only on a real web origin, never from file:// (packaged Electron without bridge).
  if (typeof location !== 'undefined' && location.protocol !== 'file:') return createDemoBackend();
  return createBlockedBackend();
}

export const AUTH_ERRORS: Record<string, string> = {
  INVALID: 'خطأ في اسم المستخدم أو كلمة المرور',
  LOCKED: 'تم قفل الحساب مؤقتاً بسبب محاولات فاشلة متكررة',
  SETUP_REQUIRED: 'يجب إعداد حساب المدير أولاً',
  ALREADY_SETUP: 'تم إعداد النظام مسبقاً',
  NO_BRIDGE: 'تعذر الاتصال بالنواة الآمنة للتطبيق',
  NETWORK: 'تعذر الاتصال بالخادم؛ تحقق من الاتصال بالإنترنت',
  RATE_LIMITED: 'محاولات كثيرة، انتظر قليلاً ثم حاول مجدداً',
  TENANT_REQUIRED: 'أدخل رمز المتجر',
};

/**
 * Admin action: store a (hashed) employee credential in the main process.
 * Returns keepPlain=true only in the insecure browser demo, where no main process exists.
 */
export async function saveEmployeeCredentials(args: { username: string; password?: string; previousUsername?: string }): Promise<{ ok: boolean; keepPlain?: boolean; reason?: string }> {
  const bridge = getBridge();
  if (!bridge) return { ok: true, keepPlain: true };
  if (args.previousUsername && args.previousUsername !== args.username) {
    const r = await bridge.invoke('auth-rename-user', { from: args.previousUsername, to: args.username });
    if (!r.ok) return { ok: false, reason: r.code === 'USERNAME_TAKEN' ? 'اسم المستخدم مستخدم مسبقاً' : 'تعذر تغيير اسم المستخدم' };
  }
  if (args.password) {
    const r = await bridge.invoke('auth-set-user-password', { username: args.username, password: args.password });
    if (!r.ok) return { ok: false, reason: r.reason || 'تعذر حفظ كلمة المرور' };
  }
  return { ok: true };
}

export async function saveAdminCredentials(args: { currentPassword: string; username: string; newPassword?: string }): Promise<{ ok: boolean; reason?: string }> {
  const bridge = getBridge();
  if (!bridge) return { ok: false, reason: 'غير متاح في الوضع التجريبي' };
  const r = await bridge.invoke('auth-set-admin-credentials', args);
  if (r.ok) return { ok: true };
  return { ok: false, reason: r.reason || (r.code === 'INVALID' ? 'كلمة المرور الحالية غير صحيحة' : r.code === 'USERNAME_TAKEN' ? 'اسم المستخدم مستخدم مسبقاً' : 'تعذر حفظ البيانات') };
}
