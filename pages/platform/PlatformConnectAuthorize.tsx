// Platform Super Admin OAuth 2.1 Consent Page (/#/platform/connect?request=<id>).
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bot, Lock, RefreshCw, ShieldAlert, Smartphone } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { ApiError } from '../../services/web/apiClient';
import { platformMcpApi } from '../../services/web/mcpApi';
import type { PlatformMcpConsentRequestView, PlatformMcpScope } from '../../server/mcp/contracts';

const PlatformConnectAuthorize: React.FC = () => {
  const [searchParams] = useSearchParams();
  const requestId = searchParams.get('request')?.trim() ?? '';
  const { language, dir } = useLanguage();
  const ar = language === 'ar';

  const [state, setState] = useState<
    | { kind: 'loading' }
    | { kind: 'error'; message: string }
    | { kind: 'ready'; req: PlatformMcpConsentRequestView }
  >({ kind: 'loading' });

  const [scopes, setScopes] = useState<Set<PlatformMcpScope>>(new Set(['platform:read']));
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!requestId) {
      setState({ kind: 'error', message: ar ? 'معرّف الطلب مفقود.' : 'Missing request ID.' });
      return;
    }
    setState({ kind: 'loading' });
    try {
      const req = await platformMcpApi.getConsentRequest(requestId);
      setScopes(new Set(['platform:read']));
      setState({ kind: 'ready', req });
    } catch (e) {
      setState({
        kind: 'error',
        message: e instanceof ApiError ? e.message : (ar ? 'تعذر تحميل الطلب' : 'Failed to load request'),
      });
    }
  }, [requestId, ar]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleScope = (s: PlatformMcpScope) => {
    if (s === 'platform:read') return;
    setScopes((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  };

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || !code.trim()) {
      setSubmitError(ar ? 'أدخل كلمة المرور ورمز التحقق (2FA)' : 'Enter password and 2FA code');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await platformMcpApi.approveConsent(requestId, {
        password,
        code: code.trim(),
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
      const res = await platformMcpApi.denyConsent(requestId);
      window.location.assign(res.redirectTo);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : (ar ? 'تعذر الرفض' : 'Deny failed'));
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto py-6" dir={dir}>
      <div className="bg-surface border border-cardAccent rounded-3xl p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-primary/10 flex items-center justify-center">
            <Bot className="text-primary" size={22} />
          </div>
          <div>
            <h1 className="text-lg font-black">
              {ar ? 'الموافقة على ربط MCP للمنصة' : 'Authorize Platform MCP Connection'}
            </h1>
            <p className="text-xs font-bold text-secondary">Super Admin OAuth 2.1</p>
          </div>
        </div>

        {state.kind === 'loading' && (
          <div className="flex justify-center py-8">
            <RefreshCw className="animate-spin text-primary" size={26} />
          </div>
        )}

        {state.kind === 'error' && (
          <div role="alert" className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 text-center space-y-2">
            <ShieldAlert className="mx-auto text-red-400" size={28} />
            <p className="font-black text-sm">{state.message}</p>
          </div>
        )}

        {state.kind === 'ready' && (
          <>
            {!state.req.totpEnabled ? (
              <div role="alert" className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 space-y-2">
                <p className="font-black text-sm text-red-400">
                  {ar
                    ? 'يجب تفعيل التحقق بخطوتين (2FA) قبل الموافقة على ربط المنصة.'
                    : 'Two-Factor Authentication (2FA) must be enabled before approving Platform MCP.'}
                </p>
              </div>
            ) : (
              <form onSubmit={handleApprove} className="space-y-4">
                <div className="bg-background/60 border border-cardAccent rounded-2xl p-4 space-y-1.5 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="text-secondary font-bold">{ar ? 'المشرف' : 'Admin'}</span>
                    <span className="font-black">{state.req.adminName || state.req.adminEmail}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-secondary font-bold">{ar ? 'الأداة' : 'Client'}</span>
                    <span className="font-black text-primary">{state.req.clientName}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-secondary font-bold">{ar ? 'ترسل البيانات إلى' : 'Sends data to'}</span>
                    <span dir="ltr" data-testid="redirect-host" className="font-black break-all">{state.req.redirectHost}</span>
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
                  <p className="text-xs font-black text-secondary">{ar ? 'الصلاحيات:' : 'Scopes:'}</p>
                  <label className="flex items-center gap-2 bg-background/50 border border-cardAccent rounded-xl px-3 py-2 text-sm font-bold">
                    <input type="checkbox" checked disabled className="w-4 h-4 accent-primary" />
                    <span>{ar ? 'إجماليات المنصة والمتاجر (إلزامي)' : 'Platform & Store Aggregates (required)'}</span>
                  </label>
                  <label className="flex items-center gap-2 bg-background/50 border border-cardAccent rounded-xl px-3 py-2 text-sm font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={scopes.has('platform:contacts')}
                      onChange={() => toggleScope('platform:contacts')}
                      className="w-4 h-4 accent-primary"
                    />
                    <span>{ar ? 'بيانات تواصل أصحاب المتاجر' : 'Store Owner Contact Details'}</span>
                  </label>
                </div>

                {submitError && (
                  <p role="alert" className="text-sm font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl p-3">
                    {submitError}
                  </p>
                )}

                <div>
                  <label className="block text-xs font-black text-secondary mb-1 flex items-center gap-1">
                    <Lock size={13} /> {ar ? 'كلمة المرور' : 'Password'}
                  </label>
                  <input
                    type="password"
                    dir="ltr"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-xl text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="block text-xs font-black text-secondary mb-1 flex items-center gap-1">
                    <Smartphone size={13} /> {ar ? 'رمز التحقق بخطوتين (6 أرقام)' : '2FA Code (6 digits)'}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    inputMode="numeric"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="123456"
                    required
                    className="w-full px-3 py-2 bg-background border border-cardAccent rounded-xl text-sm font-mono font-bold"
                  />
                </div>

                <div className="flex gap-2">
                  <button type="submit" disabled={submitting} className="flex-1 py-2.5 rounded-xl bg-primary text-background font-black text-sm disabled:opacity-50">
                    {submitting ? (ar ? 'جارٍ الموافقة…' : 'Approving…') : (ar ? 'موافقة وربط' : 'Approve & Connect')}
                  </button>
                  <button type="button" disabled={submitting} onClick={handleDeny} className="px-4 py-2.5 rounded-xl border border-cardAccent text-secondary font-black text-sm">
                    {ar ? 'رفض' : 'Deny'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default PlatformConnectAuthorize;
