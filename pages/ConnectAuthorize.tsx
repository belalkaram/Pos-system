// OAuth 2.1 Consent Page for Tenant MCP (/#/connect/authorize?request=<id>).
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bot, Lock, RefreshCw, ShieldAlert, ShieldCheck, Store } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { ApiError } from '../services/web/apiClient';
import { tenantMcpApi } from '../services/web/mcpApi';
import type { McpConsentRequestView, TenantMcpScope } from '../server/mcp/contracts';
import { MCP_PRIVACY_NOTICE } from './Settings/mcpGuides';

const ConnectAuthorize: React.FC = () => {
  const [searchParams] = useSearchParams();
  const requestId = searchParams.get('request')?.trim() ?? '';
  const { language, dir } = useLanguage();
  const ar = language === 'ar';
  const { login, isAuthenticated } = useAuth();

  const [state, setState] = useState<
    | { kind: 'loading' }
    | { kind: 'need_login' }
    | { kind: 'owner_only'; message: string }
    | { kind: 'error'; message: string }
    | { kind: 'ready'; req: McpConsentRequestView }
  >({ kind: 'loading' });

  // Inline login state when unauthenticated (SameSite=Strict first-hop redirect)
  const [storeSlug, setStoreSlug] = useState(() => {
    try {
      return localStorage.getItem('web_last_store') || '';
    } catch {
      return '';
    }
  });
  const [username, setUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  // Consent form state
  const [scopes, setScopes] = useState<Set<TenantMcpScope>>(
    new Set(['erp:read', 'erp:hr', 'erp:contacts']),
  );
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadRequest = useCallback(async () => {
    if (!requestId) {
      setState({ kind: 'error', message: ar ? 'معرّف طلب الربط مفقود.' : 'Missing authorization request ID.' });
      return;
    }
    setState({ kind: 'loading' });
    try {
      const req = await tenantMcpApi.getConsentRequest(requestId);
      setScopes(new Set(['erp:read', 'erp:hr', 'erp:contacts']));
      setState({ kind: 'ready', req });
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 401) {
          setState({ kind: 'need_login' });
          return;
        }
        if (e.status === 403 && e.code === 'OWNER_ONLY') {
          setState({
            kind: 'owner_only',
            message: ar ? 'الربط متاح لمالك المتجر فقط' : 'Linking is available to the store owner only',
          });
          return;
        }
        setState({ kind: 'error', message: e.message });
        return;
      }
      setState({ kind: 'error', message: ar ? 'تعذر تحميل طلب الربط' : 'Failed to load consent request' });
    }
  }, [requestId, ar]);

  useEffect(() => {
    void loadRequest();
  }, [loadRequest, isAuthenticated]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError('');
    try {
      const res = await login(username.trim(), loginPassword, storeSlug.trim());
      if (res.ok) {
        setLoginPassword('');
        await loadRequest();
      } else {
        setLoginError((res as { reason?: string }).reason || (ar ? 'بيانات الدخول غير صحيحة' : 'Invalid credentials'));
      }
    } catch {
      setLoginError(ar ? 'تعذر تسجيل الدخول' : 'Sign in failed');
    } finally {
      setLoginBusy(false);
    }
  };

  const toggleScope = (scope: TenantMcpScope) => {
    if (scope === 'erp:read') return;
    setScopes((prev) => {
      const next = new Set(prev);
      if (next.has(scope)) next.delete(scope);
      else next.add(scope);
      return next;
    });
  };

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmPassword) {
      setSubmitError(ar ? 'أدخل كلمة المرور للتأكيد' : 'Enter your password to confirm');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await tenantMcpApi.approveConsent(requestId, {
        password: confirmPassword,
        scopes: [...scopes],
      });
      window.location.assign(res.redirectTo);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : (ar ? 'فشلت الموافقة' : 'Approval failed'));
      setSubmitting(false);
    }
  };

  const handleDeny = async () => {
    setSubmitting(true);
    try {
      const res = await tenantMcpApi.denyConsent(requestId);
      window.location.assign(res.redirectTo);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : (ar ? 'تعذر الرفض' : 'Deny failed'));
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-background text-textPrimary flex items-center justify-center p-4 font-cairo" dir={dir}>
      <div className="w-full max-w-lg bg-surface border border-cardAccent rounded-3xl p-6 space-y-5 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-primary/10 flex items-center justify-center">
            <Bot className="text-primary" size={24} />
          </div>
          <div>
            <h1 className="text-lg font-black">
              {ar ? 'الموافقة على ربط الذكاء الاصطناعي' : 'Authorize AI Connection'}
            </h1>
            <p className="text-xs font-bold text-secondary">Smart Accountant POS / ERP · MCP OAuth</p>
          </div>
        </div>

        {state.kind === 'loading' && (
          <div className="flex justify-center py-10">
            <RefreshCw className="animate-spin text-primary" size={28} />
          </div>
        )}

        {state.kind === 'need_login' && (
          <form onSubmit={handleLogin} className="space-y-3">
            <p className="text-sm font-bold text-secondary">
              {ar
                ? 'سجّل الدخول بحساب مالك المتجر للمتابعة والموافقة على الربط.'
                : 'Sign in with your store owner account to review and approve this connection.'}
            </p>
            {loginError && (
              <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">
                {loginError}
              </p>
            )}
            <div>
              <label className="block text-xs font-black text-secondary mb-1">
                {ar ? 'رمز المتجر' : 'Store Code'}
              </label>
              <input
                type="text"
                dir="ltr"
                value={storeSlug}
                onChange={(e) => setStoreSlug(e.target.value)}
                required
                className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-sm font-bold"
              />
            </div>
            <div>
              <label className="block text-xs font-black text-secondary mb-1">
                {ar ? 'اسم المستخدم' : 'Username'}
              </label>
              <input
                type="text"
                dir="ltr"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-sm font-bold"
              />
            </div>
            <div>
              <label className="block text-xs font-black text-secondary mb-1">
                {ar ? 'كلمة المرور' : 'Password'}
              </label>
              <input
                type="password"
                dir="ltr"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                required
                className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-sm font-bold"
              />
            </div>
            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 rounded-2xl bg-primary text-background font-black text-sm disabled:opacity-50"
            >
              {loginBusy ? (ar ? 'جارٍ الدخول…' : 'Signing in…') : (ar ? 'تسجيل الدخول' : 'Sign In')}
            </button>
          </form>
        )}

        {(state.kind === 'owner_only' || state.kind === 'error') && (
          <div role="alert" className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 text-center space-y-2">
            <ShieldAlert className="mx-auto text-red-400" size={32} />
            <p className="font-black text-textPrimary">{state.message}</p>
          </div>
        )}

        {state.kind === 'ready' && (
          <form onSubmit={handleApprove} className="space-y-4">
            <div className="bg-background/70 border border-cardAccent rounded-2xl p-4 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-secondary font-bold flex items-center gap-1.5">
                  <Store size={15} /> {ar ? 'المتجر' : 'Store'}
                </span>
                <span className="font-black text-textPrimary">
                  {state.req.storeName} (<span dir="ltr">{state.req.storeSlug}</span>)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-secondary font-bold">{ar ? 'الأداة الطالبة' : 'AI Client'}</span>
                <span className="font-black text-primary">{state.req.clientName}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-secondary font-bold">{ar ? 'ترسل البيانات إلى' : 'Sends data to'}</span>
                <span dir="ltr" data-testid="redirect-host" className="font-black text-textPrimary break-all">{state.req.redirectHost}</span>
              </div>
              {state.req.clientKind === 'manual' && (
                <p role="note" className="text-xs font-bold text-amber-500">
                  {ar
                    ? 'هذه أداة أضيفت يدوياً. وافق فقط إذا كنت أنت من أضافها وتعرف هذا الموقع.'
                    : 'This client was added manually. Approve only if you added it and recognise this site.'}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-black text-secondary">
                {ar ? 'الصلاحيات الممنوحة (قراءة فقط):' : 'Granted Scopes (Read-Only):'}
              </p>
              {(
                [
                  {
                    id: 'erp:read' as TenantMcpScope,
                    locked: true,
                    ar: 'قراءة البيانات التشغيلية والمالية والتقارير (إلزامي)',
                    en: 'Read operational, financial data & reports (required)',
                  },
                  {
                    id: 'erp:hr' as TenantMcpScope,
                    locked: false,
                    ar: 'بيانات الموظفين والرواتب والحضور والسلف',
                    en: 'Employees, payroll, attendance & loans',
                  },
                  {
                    id: 'erp:contacts' as TenantMcpScope,
                    locked: false,
                    ar: 'هواتف وعناوين وبريد العملاء والموردين',
                    en: 'Customer & supplier phones, emails & addresses',
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.id}
                  className="flex items-center gap-2.5 bg-background/50 border border-cardAccent rounded-2xl px-3.5 py-2.5 text-sm font-bold cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={scopes.has(item.id)}
                    disabled={item.locked}
                    onChange={() => toggleScope(item.id)}
                    className="w-4 h-4 accent-primary"
                  />
                  <span>{ar ? item.ar : item.en}</span>
                </label>
              ))}
            </div>

            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3 flex items-start gap-2.5">
              <ShieldCheck className="text-amber-500 shrink-0 mt-0.5" size={18} />
              <p className="text-xs font-bold text-textPrimary">
                {ar ? MCP_PRIVACY_NOTICE.ar : MCP_PRIVACY_NOTICE.en}
              </p>
            </div>

            {submitError && (
              <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-2xl p-3">
                {submitError}
              </p>
            )}

            <div>
              <label className="block text-xs font-black text-secondary mb-1 flex items-center gap-1">
                <Lock size={13} /> {ar ? 'أعد إدخال كلمة المرور للموافقة' : 'Confirm Password to Approve'}
              </label>
              <input
                type="password"
                dir="ltr"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-sm font-bold"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 py-2.5 rounded-2xl bg-primary text-background font-black text-sm disabled:opacity-50"
              >
                {submitting ? (ar ? 'جارٍ الموافقة…' : 'Approving…') : (ar ? 'موافقة وربط' : 'Approve & Connect')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleDeny}
                className="px-5 py-2.5 rounded-2xl border border-cardAccent text-secondary font-black text-sm hover:text-textPrimary disabled:opacity-50"
              >
                {ar ? 'رفض' : 'Deny'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default ConnectAuthorize;
