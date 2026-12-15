import React, { createContext, useContext, useState, ReactNode, useEffect, useMemo } from 'react';
import { UserRole, Employee } from '../types';
import { AuthBackend, AuthResult, AuthSession, selectBackend } from '../security/authClient';

interface AuthContextType {
  isAuthenticated: boolean;
  userRole: UserRole | null;
  login: (u: string, p: string, tenant?: string) => Promise<AuthResult>;
  setupAdmin: (u: string, p: string) => Promise<AuthResult>;
  changePassword: (oldPassword: string, newPassword: string) => Promise<AuthResult>;
  logout: () => void;
  user: string | null;
  currentEmployee: Employee | null;
  isLoading: boolean;
  needsSetup: boolean;
  mustChangePassword: boolean;
  /** true only for the insecure browser-only demo (no Electron main process). */
  isDemoMode: boolean;
  /** web app on the API server */
  isWeb: boolean;
  /** web: server permissions + modules for this session */
  access: AuthSession['access'] | null;
  tenant: AuthSession['tenant'] | null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Remove credentials left in localStorage by older versions (Electron only). */
function scrubLegacyStorage() {
  try {
    ['isAuthenticated', 'userRole', 'userName', 'currentEmployee'].forEach((k) => localStorage.removeItem(k));
    const emps = localStorage.getItem('employees');
    if (emps) localStorage.setItem('employees', JSON.stringify((JSON.parse(emps) as any[]).map((e) => ({ ...e, password: '', passwordEncrypted: '' }))));
    const s = localStorage.getItem('settings');
    if (s) localStorage.setItem('settings', JSON.stringify({ ...JSON.parse(s), adminPassword: '' }));
  } catch { /* storage unavailable */ }
}

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const backend: AuthBackend = useMemo(() => selectBackend(), []);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    if (!backend.isDemo) scrubLegacyStorage();
    (async () => {
      try {
        const [st, ses] = await Promise.all([backend.status(), backend.session()]);
        if (!cancelled) { setNeedsSetup(st.needsSetup); setSession(ses); }
      } catch (e) {
        console.error('Auth init failed');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [backend]);

  useEffect(() => {
    const onSessionUpdated = (e: Event) => {
      const next = (e as CustomEvent<AuthSession>).detail;
      if (next) setSession(next);
    };
    window.addEventListener('auth-session-updated', onSessionUpdated);
    return () => window.removeEventListener('auth-session-updated', onSessionUpdated);
  }, []);

  const apply = (r: AuthResult) => {
    if (r.ok && r.session) { setSession(r.session); setNeedsSetup(false); }
    return r;
  };

  const login = async (u: string, p: string, tenant?: string) => {
    try { return apply(await backend.login(u, p, tenant)); } catch { return { ok: false, code: 'INVALID' } as AuthResult; }
  };
  const setupAdmin = async (u: string, p: string) => {
    try { return apply(await backend.setup(u, p)); } catch { return { ok: false, code: 'INVALID' } as AuthResult; }
  };
  const changePassword = async (o: string, n: string) => {
    try {
      const r = await backend.changePassword(o, n);
      // web: the server ended every session of the user and the bridge signed in again -> take the new session
      if (r.ok && r.session) setSession(r.session);
      else if (r.ok) setSession((s) => (s ? { ...s, mustChangePassword: false } : s));
      else if ((r as { code?: string }).code === 'RELOGIN') setSession(null);
      return r;
    } catch { return { ok: false, code: 'INVALID' } as AuthResult; }
  };
  const logout = () => {
    setSession(null);
    const done = backend.logout().catch(() => {});
    // web: drop every in-memory trace of the store (contexts, caches) with a clean reload
    if (backend.isWeb) void done.then(() => { window.location.hash = '#/login'; window.location.reload(); });
  };

  return (
    <AuthContext.Provider value={{
      isAuthenticated: !!session,
      userRole: session?.role ?? null,
      login, setupAdmin, changePassword, logout,
      user: session?.displayName ?? null,
      currentEmployee: session?.employee ?? null,
      isLoading, needsSetup,
      mustChangePassword: !!session?.mustChangePassword,
      isDemoMode: backend.isDemo,
      isWeb: !!backend.isWeb,
      access: session?.access ?? null,
      tenant: session?.tenant ?? null,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};
