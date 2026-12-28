// Platform Super Admin -> AI Connect (/platform/ai-connect).
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Database,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Unplug,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { Modal } from '../../components/ui/Modal';
import { ApiError } from '../../services/web/apiClient';
import { platformMcpApi } from '../../services/web/mcpApi';
import type {
  McpCreatedManualClientResult,
  PlatformMcpStatusResponse,
} from '../../server/mcp/contracts';
import { useToastStore } from '../../store/toastStore';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';
import { MCP_CLIENT_GUIDES } from '../Settings/mcpGuides';

const PLATFORM_SCOPE_LABELS: Record<string, { ar: string; en: string }> = {
  'platform:read': { ar: 'إجماليات المنصة والمتاجر', en: 'Platform & Store Aggregates' },
  'platform:contacts': { ar: 'بيانات تواصل أصحاب المتاجر', en: 'Store Owner Contact Details' },
};

const PlatformAiConnect: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { addToast } = useToastStore();

  const [status, setStatus] = useState<PlatformMcpStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [refreshingMetrics, setRefreshingMetrics] = useState(false);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [clientName, setClientName] = useState('');
  const [redirectUrisText, setRedirectUrisText] = useState(
    'https://vertexaisearch.cloud.google.com/oauth-redirect',
  );
  const [creatingClient, setCreatingClient] = useState(false);
  const [createdSecret, setCreatedSecret] = useState<McpCreatedManualClientResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await platformMcpApi.status();
      setStatus(data);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : (ar ? 'تعذر تحميل حالة الربط' : 'Failed to load status'));
    } finally {
      setLoading(false);
    }
  }, [ar]);

  useEffect(() => {
    void load();
  }, [load]);

  const copyValue = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 2000);
      addToast(ar ? `تم نسخ ${label}` : `Copied ${label}`, 'success');
    } catch {
      addToast(ar ? 'تعذر النسخ' : 'Failed to copy', 'error');
    }
  };

  const handleRefreshMetrics = async () => {
    setRefreshingMetrics(true);
    try {
      await platformMcpApi.refreshMetrics();
      addToast(ar ? 'تم تحديث إحصائيات المنصة' : 'Platform metrics refreshed', 'success');
      await load();
    } catch (e) {
      addToast(e instanceof Error ? e.message : (ar ? 'تعذر التحديث' : 'Refresh failed'), 'error');
    } finally {
      setRefreshingMetrics(false);
    }
  };

  const handleRevokeGrant = async (id: string) => {
    setBusyId(id);
    try {
      await platformMcpApi.revokeGrant(id);
      addToast(ar ? 'تم فصل الاتصال' : 'Connection disconnected', 'success');
      await load();
    } catch (e) {
      addToast(e instanceof Error ? e.message : (ar ? 'تعذر فصل الاتصال' : 'Disconnect failed'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = clientName.trim();
    const uris = redirectUrisText.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    if (!name || !uris.length) return;
    setCreatingClient(true);
    try {
      const res = await platformMcpApi.createClient({ name, redirectUris: uris });
      setCreatedSecret(res);
      setClientName('');
      await load();
    } catch (e2) {
      addToast(e2 instanceof Error ? e2.message : (ar ? 'تعذر إنشاء العميل' : 'Failed to create client'), 'error');
    } finally {
      setCreatingClient(false);
    }
  };

  const handleDeleteClient = async (id: string) => {
    setBusyId(`client-${id}`);
    try {
      await platformMcpApi.deleteClient(id);
      addToast(ar ? 'تم حذف العميل' : 'Client deleted', 'success');
      await load();
    } catch (e2) {
      addToast(e2 instanceof Error ? e2.message : (ar ? 'تعذر الحذف' : 'Delete failed'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const fmtDate = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

  if (loading) return <RefreshCw className="animate-spin text-primary" />;
  if (error) {
    return (
      <div role="alert" className="bg-surface border border-cardAccent rounded-2xl p-6 text-center space-y-3">
        <AlertTriangle className="mx-auto text-red-400" size={28} />
        <p className="font-black">{error}</p>
        <button type="button" onClick={load} className="px-4 py-2 rounded-xl bg-primary text-background text-xs font-black">
          {ar ? 'إعادة المحاولة' : 'Retry'}
        </button>
      </div>
    );
  }

  const activeGrants = (status?.grants ?? []).filter((g) => !g.revokedAt);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-black flex items-center gap-2">
            <Bot className="text-primary" size={24} />
            {ar ? 'ربط المنصة بالذكاء الاصطناعي (MCP)' : 'Platform AI Connect (MCP)'}
          </h1>
          <p className="text-sm text-secondary font-bold mt-1">
            {ar
              ? 'استعلم عن إجماليات كل المتاجر والاشتراكات من Claude أو ChatGPT أو Gemini (يتطلب التحقق بخطوتين).'
              : 'Query aggregate store metrics and subscriptions from Claude, ChatGPT, or Gemini (requires 2FA).'}
          </p>
        </div>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black border border-cardAccent text-secondary hover:text-textPrimary">
          <RefreshCw size={14} /> {ar ? 'تحديث' : 'Refresh'}
        </button>
      </div>

      {!status?.totpEnabled && (
        <div role="alert" className="bg-red-500/10 border border-red-500/30 rounded-2xl p-4 flex items-start gap-3">
          <ShieldAlert className="text-red-400 shrink-0 mt-0.5" size={20} />
          <p className="text-sm font-bold text-textPrimary">
            {ar
              ? 'التحقق بخطوتين (2FA) غير مفعّل لحسابك. يجب تفعيله من القائمة الجانبية قبل ربط أي أداة ذكاء اصطناعي بالمنصة.'
              : 'Two-Factor Authentication (2FA) is not enabled. Enable 2FA from the sidebar before connecting a Platform MCP client.'}
          </p>
        </div>
      )}

      {/* Platform MCP URL */}
      <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-black flex items-center gap-2">
            <Link2 size={16} className="text-primary" /> {ar ? 'رابط خادم MCP للمنصة' : 'Platform MCP URL'}
          </h2>
          <span className={`px-2.5 py-0.5 rounded-lg text-xs font-black ${status?.enabled ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-400'}`}>
            {status?.enabled ? (ar ? 'مفعّل' : 'Enabled') : (ar ? 'غير مفعّل' : 'Disabled')}
          </span>
        </div>
        {status?.mcpUrl ? (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <code dir="ltr" className="flex-1 min-w-0 bg-background border border-cardAccent rounded-xl px-3.5 py-2 text-xs font-mono font-bold text-primary break-all select-all">
              {status.mcpUrl}
            </code>
            <button type="button" onClick={() => copyValue('pmcp-url', status.mcpUrl!, ar ? 'رابط MCP' : 'MCP URL')} className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-background font-black text-xs shrink-0">
              {copiedKey === 'pmcp-url' ? <Check size={14} /> : <Copy size={14} />}
              {ar ? 'نسخ' : 'Copy'}
            </button>
          </div>
        ) : (
          <p className="text-sm font-bold text-secondary">
            {ar ? 'خادم MCP للمنصة غير مفعّل في البيئة الحالية.' : 'Platform MCP is disabled in the current environment.'}
          </p>
        )}
      </section>

      {/* Metrics Freshness Card */}
      <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-black flex items-center gap-2">
            <Database size={16} className="text-primary" /> {ar ? 'حالة إحصائيات المنصة المجمّعة' : 'Platform Metrics Freshness'}
          </h2>
          <button
            type="button"
            disabled={refreshingMetrics}
            onClick={handleRefreshMetrics}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary text-background text-xs font-black disabled:opacity-50"
          >
            <RefreshCw size={13} className={refreshingMetrics ? 'animate-spin' : ''} />
            {ar ? 'حدّث الآن' : 'Refresh Now'}
          </button>
        </div>
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <div className="bg-background/60 border border-cardAccent rounded-xl p-3">
            <p className="text-[11px] font-black text-secondary">{ar ? 'آخر تحديث ناجح' : 'Last Successful Refresh'}</p>
            <p className="font-bold text-textPrimary mt-0.5">{fmtDate(status?.metrics.lastSuccessAt ?? null)}</p>
          </div>
          <div className="bg-background/60 border border-cardAccent rounded-xl p-3">
            <p className="text-[11px] font-black text-secondary">{ar ? 'آخر تجميع كامل' : 'Last Full Aggregation'}</p>
            <p className="font-bold text-textPrimary mt-0.5">{fmtDate(status?.metrics.lastFullAt ?? null)}</p>
          </div>
        </div>
        <p className="text-[11px] font-bold text-secondary">
          {ar ? 'يخضع التحديث اليدوي لفترة انتظار 10 دقائق بين كل عملية تجميع.' : 'Manual refresh has a 10-minute cooldown between aggregation runs.'}
        </p>
        {(status?.metrics.failedStores.length ?? 0) > 0 && (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 space-y-1">
            <p className="text-xs font-black text-red-400">
              {ar ? 'متاجر تعذر تجميعها:' : 'Failed Stores:'} ({status!.metrics.failedStores.length})
            </p>
            {status!.metrics.failedStores.map((fs) => (
              <p key={fs.tenantId} className="text-xs font-bold text-textPrimary">
                <span dir="ltr" className="font-mono">{fs.slug}</span>: {fs.lastError}
              </p>
            ))}
          </div>
        )}
      </section>

      {/* Guides */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {MCP_CLIENT_GUIDES.map((g) => (
          <div key={g.id} className="bg-surface border border-cardAccent rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-black text-textPrimary">{g.name}</h3>
              <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-primary/10 text-primary">
                {ar ? g.badgeAr : g.badgeEn}
              </span>
            </div>
            <ol className="space-y-1 text-xs font-bold text-secondary list-decimal list-inside">
              {(ar ? g.stepsAr : g.stepsEn).map((s, i) => (
                <li key={i} className="text-textPrimary/90">{s}</li>
              ))}
            </ol>
            {(ar ? g.noteAr : g.noteEn) && (
              <p className="text-[11px] font-bold text-secondary border-t border-cardAccent/60 pt-2 break-words">
                {ar ? g.noteAr : g.noteEn}
              </p>
            )}
          </div>
        ))}
      </section>

      {/* Active Grants */}
      <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
        <h2 className="font-black">{ar ? 'اتصالات المنصة النشطة' : 'Active Platform Connections'} ({activeGrants.length})</h2>
        {activeGrants.length === 0 ? (
          <p className="text-sm font-bold text-secondary text-center py-4">
            {ar ? 'لا توجد اتصالات نشطة حالياً.' : 'No active connections yet.'}
          </p>
        ) : (
          <div className="space-y-2">
            {activeGrants.map((g) => (
              <div key={g.id} className="bg-background/60 border border-cardAccent rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-sm">{g.clientName}</span>
                    <span dir="ltr" className="text-xs font-mono text-secondary">{g.clientId}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {g.scopes.map((s) => (
                      <span key={s} className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-primary/10 text-primary">
                        {PLATFORM_SCOPE_LABELS[s] ? (ar ? PLATFORM_SCOPE_LABELS[s].ar : PLATFORM_SCOPE_LABELS[s].en) : s}
                      </span>
                    ))}
                  </div>
                  <p className="text-[11px] font-bold text-secondary">
                    {ar ? 'تاريخ الربط' : 'Connected'}: {fmtDate(g.createdAt)} · {ar ? 'آخر استخدام' : 'Last used'}: {fmtDate(g.lastUsedAt)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === g.id}
                  onClick={() => handleRevokeGrant(g.id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-red-500/30 text-red-400 text-xs font-black hover:bg-red-500/10"
                >
                  <Unplug size={13} /> {ar ? 'فصل' : 'Disconnect'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Advanced Manual Clients */}
      <section className="bg-surface border border-cardAccent rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-black flex items-center gap-2">
            <KeyRound size={16} className="text-primary" /> {ar ? 'متقدم: عميل OAuth يدوي' : 'Advanced: Manual OAuth Client'}
          </h2>
          <button type="button" onClick={() => setShowAdvanced((v) => !v)} className="text-xs font-black text-primary hover:underline">
            {showAdvanced ? (ar ? 'إخفاء' : 'Hide') : (ar ? 'إظهار' : 'Show')}
          </button>
        </div>
        {showAdvanced && (
          <div className="space-y-3">
            <form onSubmit={handleCreateClient} className="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">
              <div>
                <label className="block text-xs font-black text-secondary mb-1">{ar ? 'اسم العميل' : 'Client Name'}</label>
                <input type="text" value={clientName} onChange={(e) => setClientName(e.target.value)} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-xl text-sm font-bold" />
              </div>
              <div>
                <label className="block text-xs font-black text-secondary mb-1">{ar ? 'عناوين الرجوع' : 'Redirect URIs'}</label>
                <input type="text" dir="ltr" value={redirectUrisText} onChange={(e) => setRedirectUrisText(e.target.value)} className="w-full px-3 py-2 bg-background border border-cardAccent rounded-xl text-sm font-mono font-bold" />
              </div>
              <button type="submit" disabled={creatingClient} className="inline-flex items-center justify-center gap-1 px-4 py-2 rounded-xl bg-primary text-background font-black text-xs">
                <Plus size={14} /> {ar ? 'إنشاء' : 'Create'}
              </button>
            </form>
            {(status?.manualClients ?? []).map((mc) => (
              <div key={mc.id} className="bg-background/60 border border-cardAccent rounded-xl p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-black text-sm">{mc.name}</p>
                  <p dir="ltr" className="text-xs font-mono text-secondary break-all">{mc.clientId}</p>
                </div>
                <button type="button" disabled={busyId === `client-${mc.id}`} onClick={() => handleDeleteClient(mc.id)} className="inline-flex items-center gap-1 px-3 py-1 rounded-xl border border-red-500/30 text-red-400 text-xs font-black">
                  <Trash2 size={13} /> {ar ? 'حذف' : 'Delete'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {createdSecret && (
        <Modal isOpen onClose={() => setCreatedSecret(null)}>
          <Modal.Header title={ar ? 'تم إنشاء العميل اليدوي' : 'Manual Client Created'} subtitle={ar ? 'انسخ Client Secret الآن — لن يظهر مجدداً.' : 'Copy Client Secret now — shown once only.'} />
          <Modal.Body>
            <div className="space-y-2 text-xs">
              <div>
                <p className="font-black text-secondary mb-1">Client ID</p>
                <code dir="ltr" className="block bg-background border border-cardAccent rounded-xl p-2 font-mono break-all">{createdSecret.client.clientId}</code>
              </div>
              <div>
                <p className="font-black text-secondary mb-1">Client Secret</p>
                <code dir="ltr" className="block bg-background border border-cardAccent rounded-xl p-2 font-mono text-primary break-all">{createdSecret.clientSecret}</code>
              </div>
            </div>
          </Modal.Body>
          <Modal.Footer>
            <button type="button" onClick={() => setCreatedSecret(null)} className="w-full py-2 rounded-xl bg-primary text-background font-black text-xs">
              {ar ? 'إغلاق' : 'Close'}
            </button>
          </Modal.Footer>
        </Modal>
      )}
    </div>
  );
};

export default PlatformAiConnect;
