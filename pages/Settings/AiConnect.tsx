// Settings -> AI Connect (/settings/ai-connect): owner-only MCP connection manager.
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unplug,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { usePermissions } from '../../security/usePermissions';
import { Modal } from '../../components/ui/Modal';
import { ApiError } from '../../services/web/apiClient';
import { tenantMcpApi } from '../../services/web/mcpApi';
import type {
  McpCreatedManualClientResult,
  TenantMcpStatusResponse,
} from '../../server/mcp/contracts';
import { useToastStore } from '../../store/toastStore';
import { confirmDialog } from '../../store/dialogStore';
import { AR_GREGORIAN_LOCALE } from '../../utils/dateFormat';
import { MCP_CLIENT_GUIDES, MCP_PRIVACY_NOTICE } from './mcpGuides';

const SCOPE_LABELS: Record<string, { ar: string; en: string }> = {
  'erp:read': { ar: 'قراءة البيانات والتقارير', en: 'Read Store Data & Reports' },
  'erp:hr': { ar: 'الموارد البشرية والرواتب', en: 'HR & Payroll' },
  'erp:contacts': { ar: 'جهات اتصال العملاء والموردين', en: 'Customer & Supplier Contacts' },
};

const AiConnect: React.FC = () => {
  const { language, dir } = useLanguage();
  const ar = language === 'ar';
  const perms = usePermissions();
  const { addToast } = useToastStore();

  const [status, setStatus] = useState<TenantMcpStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Manual client creation state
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
      const data = await tenantMcpApi.status();
      setStatus(data);
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : (ar ? 'تعذر تحميل حالة الربط' : 'Failed to load AI Connect status');
      setError(msg);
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
      addToast(ar ? 'تعذر النسخ إلى الحافظة' : 'Failed to copy to clipboard', 'error');
    }
  };

  const handleRevokeGrant = async (grantId: string) => {
    setBusyId(grantId);
    try {
      await tenantMcpApi.revokeGrant(grantId);
      addToast(ar ? 'تم فصل الاتصال' : 'Connection disconnected', 'success');
      await load();
    } catch (e) {
      addToast(e instanceof Error ? e.message : (ar ? 'تعذر فصل الاتصال' : 'Failed to disconnect'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeAll = async () => {
    const ok = await confirmDialog(
      ar ? 'هل تريد فصل كل اتصالات الذكاء الاصطناعي لهذا المتجر؟' : 'Disconnect all AI connections for this store?',
    );
    if (!ok) return;
    setBusyId('all');
    try {
      await tenantMcpApi.revokeAllGrants();
      addToast(ar ? 'تم فصل جميع الاتصالات' : 'All connections disconnected', 'success');
      await load();
    } catch (e) {
      addToast(e instanceof Error ? e.message : (ar ? 'تعذر فصل الاتصالات' : 'Failed to disconnect all'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = clientName.trim();
    const uris = redirectUrisText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!name || uris.length === 0) {
      addToast(ar ? 'أدخل اسم العميل وعنوان الرجوع' : 'Enter client name and redirect URI', 'error');
      return;
    }
    setCreatingClient(true);
    try {
      const res = await tenantMcpApi.createClient({ name, redirectUris: uris });
      setCreatedSecret(res);
      setClientName('');
      await load();
    } catch (err) {
      addToast(err instanceof Error ? err.message : (ar ? 'تعذر إنشاء العميل' : 'Failed to create client'), 'error');
    } finally {
      setCreatingClient(false);
    }
  };

  const handleDeleteClient = async (id: string) => {
    setBusyId(`client-${id}`);
    try {
      await tenantMcpApi.deleteClient(id);
      addToast(ar ? 'تم حذف العميل' : 'Client deleted', 'success');
      await load();
    } catch (err) {
      addToast(err instanceof Error ? err.message : (ar ? 'تعذر حذف العميل' : 'Failed to delete client'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const fmtDate = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(ar ? AR_GREGORIAN_LOCALE : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <RefreshCw className="animate-spin text-primary" size={28} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-surface border border-cardAccent rounded-3xl p-6 text-center space-y-3" dir={dir} role="alert">
        <AlertTriangle className="mx-auto text-red-400" size={32} />
        <p className="font-black text-textPrimary">{error}</p>
        <button
          type="button"
          onClick={load}
          className="px-4 py-2 rounded-2xl bg-primary text-background font-black text-sm"
        >
          {ar ? 'إعادة المحاولة' : 'Retry'}
        </button>
      </div>
    );
  }

  const activeGrants = (status?.grants ?? []).filter((g) => !g.revokedAt);

  return (
    <div className="space-y-5 pb-8 font-cairo" dir={dir}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-textPrimary flex items-center gap-2">
            <Bot className="text-primary" size={24} />
            {ar ? 'الربط بالذكاء الاصطناعي (MCP)' : 'AI Connect (MCP)'}
          </h1>
          <p className="text-sm text-secondary font-bold mt-1">
            {ar
              ? 'اربط متجرك بـ Claude أو ChatGPT أو Gemini للاستعلام الفوري عن المبيعات والمخزون والحسابات.'
              : 'Connect your store to Claude, ChatGPT, or Gemini to query sales, inventory, and accounting in real time.'}
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl border border-cardAccent text-xs font-black text-secondary hover:text-textPrimary"
        >
          <RefreshCw size={14} /> {ar ? 'تحديث' : 'Refresh'}
        </button>
      </div>

      {/* Privacy Notice */}
      <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex items-start gap-3">
        <ShieldCheck className="text-amber-500 shrink-0 mt-0.5" size={20} />
        <p className="text-sm font-bold text-textPrimary">{ar ? MCP_PRIVACY_NOTICE.ar : MCP_PRIVACY_NOTICE.en}</p>
      </div>

      {/* MCP Endpoint URL */}
      <section className="bg-surface border border-cardAccent rounded-3xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-black text-textPrimary flex items-center gap-2">
            <Link2 size={18} className="text-primary" />
            {ar ? 'رابط خادم MCP الخاص بمتجرك' : 'Your Store MCP Server URL'}
          </h2>
          <span
            className={`px-2.5 py-0.5 rounded-lg text-xs font-black ${
              status?.enabled ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-400'
            }`}
          >
            {status?.enabled ? (ar ? 'مفعّل' : 'Enabled') : (ar ? 'غير مفعّل' : 'Disabled')}
          </span>
        </div>

        {status?.mcpUrl ? (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <code
              dir="ltr"
              className="flex-1 min-w-0 bg-background border border-cardAccent rounded-2xl px-4 py-2.5 text-sm font-mono font-bold text-primary break-all select-all"
            >
              {status.mcpUrl}
            </code>
            <button
              type="button"
              onClick={() => copyValue('mcp-url', status.mcpUrl!, ar ? 'رابط MCP' : 'MCP URL')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-primary text-background font-black text-sm shrink-0"
            >
              {copiedKey === 'mcp-url' ? <Check size={16} /> : <Copy size={16} />}
              {ar ? 'نسخ الرابط' : 'Copy URL'}
            </button>
          </div>
        ) : (
          <p className="text-sm font-bold text-secondary">
            {ar
              ? 'خادم MCP غير مفعّل في إعدادات البيئة الحالية.'
              : 'MCP server is currently disabled in the environment configuration.'}
          </p>
        )}
      </section>

      {/* 3 Client Setup Cards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {MCP_CLIENT_GUIDES.map((g) => (
          <div key={g.id} className="bg-surface border border-cardAccent rounded-3xl p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-black text-lg text-textPrimary">{g.name}</h3>
              <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-black bg-primary/10 text-primary">
                {ar ? g.badgeAr : g.badgeEn}
              </span>
            </div>
            <ol className="space-y-2 text-xs font-bold text-secondary list-decimal list-inside flex-1">
              {(ar ? g.stepsAr : g.stepsEn).map((step, i) => (
                <li key={i} className="leading-relaxed text-textPrimary/90">
                  {step}
                </li>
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

      {/* Active Connections */}
      <section className="bg-surface border border-cardAccent rounded-3xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-black text-textPrimary">
            {ar ? 'الاتصالات النشطة' : 'Active Connections'} ({activeGrants.length})
          </h2>
          {activeGrants.length > 0 && perms.can('ai_connect', 'manage') && (
            <button
              type="button"
              disabled={busyId === 'all'}
              onClick={handleRevokeAll}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-red-500/10 text-red-400 border border-red-500/20 text-xs font-black hover:bg-red-500/20 disabled:opacity-50"
            >
              <Unplug size={14} /> {ar ? 'فصل الكل' : 'Disconnect All'}
            </button>
          )}
        </div>

        {activeGrants.length === 0 ? (
          <p className="text-sm font-bold text-secondary py-4 text-center">
            {ar ? 'لا توجد اتصالات نشطة حالياً.' : 'No active connections yet.'}
          </p>
        ) : (
          <div className="space-y-2.5">
            {activeGrants.map((g) => (
              <div
                key={g.id}
                className="bg-background/60 border border-cardAccent rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-textPrimary">{g.clientName}</span>
                    <span dir="ltr" className="text-xs font-mono text-secondary truncate">
                      {g.clientId}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {g.scopes.map((s) => (
                      <span
                        key={s}
                        className="px-2 py-0.5 rounded-lg text-[11px] font-black bg-primary/10 text-primary"
                      >
                        {SCOPE_LABELS[s] ? (ar ? SCOPE_LABELS[s].ar : SCOPE_LABELS[s].en) : s}
                      </span>
                    ))}
                  </div>
                  <p className="text-xs font-bold text-secondary">
                    {ar ? 'تاريخ الربط' : 'Connected'}: {fmtDate(g.createdAt)} ·{' '}
                    {ar ? 'آخر استخدام' : 'Last used'}: {fmtDate(g.lastUsedAt)}
                  </p>
                </div>
                {perms.can('ai_connect', 'manage') && (
                  <button
                    type="button"
                    disabled={busyId === g.id}
                    onClick={() => handleRevokeGrant(g.id)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-500/30 text-red-400 text-xs font-black hover:bg-red-500/10 shrink-0 disabled:opacity-50"
                  >
                    <Unplug size={14} /> {ar ? 'فصل' : 'Disconnect'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Usage Log */}
      <section className="bg-surface border border-cardAccent rounded-3xl p-5 space-y-3">
        <h2 className="font-black text-textPrimary">
          {ar ? 'سجل الاستخدام الأخير' : 'Recent Usage Log'}
        </h2>
        {(status?.recentCalls ?? []).length === 0 ? (
          <p className="text-sm font-bold text-secondary py-4 text-center">
            {ar ? 'لم يتم تسجيل استعلامات بعد.' : 'No tool calls recorded yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-cardAccent text-xs font-black text-secondary">
                  <th className="text-start py-2 px-3">{ar ? 'الوقت' : 'Time'}</th>
                  <th className="text-start py-2 px-3">{ar ? 'الأداة' : 'Client'}</th>
                  <th className="text-start py-2 px-3">{ar ? 'الاستعلام' : 'Tool'}</th>
                  <th className="text-start py-2 px-3">{ar ? 'النتائج' : 'Rows'}</th>
                  <th className="text-start py-2 px-3">{ar ? 'الحالة' : 'Status'}</th>
                </tr>
              </thead>
              <tbody>
                {status!.recentCalls.map((c) => (
                  <tr key={c.id} className="border-b border-cardAccent/40">
                    <td className="py-2 px-3 text-xs font-bold text-secondary whitespace-nowrap">{fmtDate(c.at)}</td>
                    <td className="py-2 px-3 font-bold text-textPrimary">{c.clientName}</td>
                    <td className="py-2 px-3 font-mono text-xs text-primary" dir="ltr">
                      {c.tool}
                    </td>
                    <td className="py-2 px-3 font-bold text-textPrimary">{c.rowCount}</td>
                    <td className="py-2 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[11px] font-black ${
                          c.status === 'ok' ? 'bg-green-500/10 text-green-500' : 'bg-red-500/10 text-red-400'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Advanced: Manual OAuth Clients */}
      <section className="bg-surface border border-cardAccent rounded-3xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-black text-textPrimary flex items-center gap-2">
            <KeyRound size={18} className="text-primary" />
            {ar ? 'متقدم: عميل OAuth يدوي' : 'Advanced: Manual OAuth Client'}
          </h2>
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="text-xs font-black text-primary hover:underline"
          >
            {showAdvanced ? (ar ? 'إخفاء' : 'Hide') : (ar ? 'إظهار' : 'Show')}
          </button>
        </div>

        {showAdvanced && (
          <div className="space-y-4">
            <form onSubmit={handleCreateClient} className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-xs font-black text-secondary mb-1">
                  {ar ? 'اسم العميل' : 'Client Name'}
                </label>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder={ar ? 'مثال: Gemini Enterprise' : 'e.g. Gemini Enterprise'}
                  className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-sm font-bold text-textPrimary"
                />
              </div>
              <div>
                <label className="block text-xs font-black text-secondary mb-1">
                  {ar ? 'عناوين الرجوع (Redirect URIs)' : 'Redirect URIs'}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={redirectUrisText}
                  onChange={(e) => setRedirectUrisText(e.target.value)}
                  className="w-full px-3 py-2 bg-background border border-cardAccent rounded-2xl text-sm font-mono font-bold text-textPrimary"
                />
              </div>
              {perms.can('ai_connect', 'manage') && (
                <button
                  type="submit"
                  disabled={creatingClient}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-primary text-background font-black text-sm disabled:opacity-50"
                >
                  <Plus size={16} /> {ar ? 'إنشاء Client ID / Secret' : 'Create Client ID / Secret'}
                </button>
              )}
            </form>

            {(status?.manualClients ?? []).length > 0 && (
              <div className="space-y-2">
                {status!.manualClients.map((mc) => (
                  <div
                    key={mc.id}
                    className="bg-background/60 border border-cardAccent rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-black text-sm text-textPrimary">{mc.name}</p>
                      <p dir="ltr" className="text-xs font-mono text-secondary break-all">
                        {mc.clientId}
                      </p>
                    </div>
                    {perms.can('ai_connect', 'manage') && (
                      <button
                        type="button"
                        disabled={busyId === `client-${mc.id}`}
                        onClick={() => handleDeleteClient(mc.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-red-500/30 text-red-400 text-xs font-black hover:bg-red-500/10"
                      >
                        <Trash2 size={14} /> {ar ? 'حذف' : 'Delete'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* One-time secret modal */}
      {createdSecret && (
        <Modal isOpen onClose={() => setCreatedSecret(null)}>
          <Modal.Header
            title={ar ? 'تم إنشاء بيانات العميل اليدوي' : 'Manual Client Created'}
            subtitle={
              ar
                ? 'انسخ Client Secret الآن — لن يظهر مرة أخرى.'
                : 'Copy the Client Secret now — it will not be shown again.'
            }
          />
          <Modal.Body>
            <div className="space-y-3">
              <div>
                <p className="text-xs font-black text-secondary mb-1">Client ID</p>
                <div className="flex items-center gap-2">
                  <code dir="ltr" className="flex-1 bg-background border border-cardAccent rounded-xl px-3 py-2 text-xs font-mono break-all">
                    {createdSecret.client.clientId}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyValue('cid', createdSecret.client.clientId, 'Client ID')}
                    className="px-3 py-2 rounded-xl border border-cardAccent text-xs font-black"
                  >
                    <Copy size={14} />
                  </button>
                </div>
              </div>
              <div>
                <p className="text-xs font-black text-secondary mb-1">Client Secret</p>
                <div className="flex items-center gap-2">
                  <code dir="ltr" className="flex-1 bg-background border border-cardAccent rounded-xl px-3 py-2 text-xs font-mono text-primary break-all">
                    {createdSecret.clientSecret}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyValue('csec', createdSecret.clientSecret, 'Client Secret')}
                    className="px-3 py-2 rounded-xl border border-cardAccent text-xs font-black"
                  >
                    <Copy size={14} />
                  </button>
                </div>
              </div>
            </div>
          </Modal.Body>
          <Modal.Footer>
            <button
              type="button"
              onClick={() => setCreatedSecret(null)}
              className="w-full py-2.5 rounded-2xl bg-primary text-background font-black text-sm"
            >
              {ar ? 'تم الحفظ' : 'Done'}
            </button>
          </Modal.Footer>
        </Modal>
      )}
    </div>
  );
};

export default AiConnect;
