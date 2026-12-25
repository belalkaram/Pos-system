// Customer-facing order display (G1), full screen on a second monitor or tablet: what is being prepared and what
// is ready to collect. Reads only /api/pos/order-display (number, status, type, time).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, LogOut, Maximize, Volume2, VolumeX, WifiOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { usePermissions } from '../../security/usePermissions';
import { api } from '../../services/web/apiClient';
import type { DisplayOrder } from '../../server/pos/orderDisplay';

const POLL_MS = 4000;

const OrderDisplay: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const { logout, tenant } = useAuth();
  const perms = usePermissions();
  const navigate = useNavigate();
  const [orders, setOrders] = useState<DisplayOrder[]>([]);
  const [problem, setProblem] = useState<'' | 'offline' | 'denied'>('');
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  /** ready numbers already announced; null until the first answer, so opening the screen stays quiet */
  const announced = useRef<Set<string> | null>(null);

  const chime = useCallback(() => {
    const ctx = audio.current;
    if (!ctx) return;
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = freq; gain.gain.value = 0.2;
      osc.start(ctx.currentTime + i * 0.25); osc.stop(ctx.currentTime + i * 0.25 + 0.22);
    });
  }, []);

  useEffect(() => {
    let stopped = false;
    const load = () => api<{ data: DisplayOrder[] }>('GET', '/api/pos/order-display')
      .then(({ data }) => {
        if (stopped) return;
        setOrders(data); setProblem('');
        const ready = data.filter((o) => o.status === 'ready').map((o) => o.number);
        if (announced.current && ready.some((n) => !announced.current!.has(n))) chime();
        announced.current = new Set(ready);
      })
      .catch((e: { status?: number }) => { if (!stopped) setProblem(e?.status === 403 ? 'denied' : 'offline'); });
    void load();
    const t = setInterval(load, POLL_MS);
    return () => { stopped = true; clearInterval(t); };
  }, [chime]);

  // browsers only allow sound after a tap: this button creates the audio context
  const toggleSound = () => {
    if (sound) { setSound(false); void audio.current?.close(); audio.current = null; return; }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audio.current = new Ctx();
    setSound(true);
    chime();
  };
  useEffect(() => () => { void audio.current?.close(); audio.current = null; }, []);

  const fullScreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => { /* not supported on this device */ });
  };

  const column = (status: DisplayOrder['status'], title: string, tone: string) => {
    const list = orders.filter((o) => o.status === status);
    return (
      <section className="flex-1 min-h-0 flex flex-col bg-surface rounded-3xl border border-cardAccent overflow-hidden" aria-label={title}>
        <h2 className={`text-center text-xl sm:text-3xl font-black py-3 text-white ${tone}`}>{title}</h2>
        <ul className="flex-1 overflow-y-auto grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] content-start gap-3 p-3" aria-live="polite">
          {list.map((o) => (
            <li key={o.number} className="rounded-2xl bg-background border border-cardAccent py-4 text-center">
              <span dir="ltr" className="block text-3xl lg:text-4xl font-black text-textPrimary tabular-nums">{o.number}</span>
              {o.type === 'delivery' && <span className="text-xs font-black text-secondary">{ar ? 'توصيل' : 'Delivery'}</span>}
            </li>
          ))}
        </ul>
        {!list.length && <p className="text-center text-secondary font-bold pb-6">{ar ? 'لا توجد طلبات' : 'No orders'}</p>}
      </section>
    );
  };

  const button = 'p-2.5 rounded-xl bg-surface border border-cardAccent text-secondary hover:text-textPrimary';
  return (
    <div className="h-dvh flex flex-col gap-3 p-3 bg-background font-cairo">
      <header className="flex items-center gap-2">
        <h1 className="flex-1 min-w-0 truncate text-lg sm:text-2xl font-black text-textPrimary">{tenant?.name}</h1>
        <button type="button" onClick={toggleSound} aria-pressed={sound} className={button} aria-label={ar ? 'صوت التنبيه' : 'Ready sound'} title={sound ? (ar ? 'الصوت مفعّل' : 'Sound on') : (ar ? 'اضغط لتفعيل الصوت' : 'Tap to turn sound on')}>
          {sound ? <Volume2 size={20} /> : <VolumeX size={20} />}
        </button>
        <button type="button" onClick={fullScreen} className={button} aria-label={ar ? 'ملء الشاشة' : 'Full screen'}><Maximize size={20} /></button>
        {perms.canAccessPath('/pos') || perms.canAccessPath('/pos/kitchen')
          ? <button type="button" onClick={() => navigate(perms.homePath)} className={button} aria-label={ar ? 'رجوع' : 'Back'}><ArrowRight size={20} className="ltr:rotate-180" /></button>
          : <button type="button" onClick={() => logout()} className={button} aria-label={ar ? 'تسجيل الخروج' : 'Sign out'}><LogOut size={20} /></button>}
      </header>
      {problem && (
        <p role="alert" className="flex items-center justify-center gap-2 rounded-2xl bg-red-600 text-white font-black py-3 px-4 text-center">
          <WifiOff size={20} className="shrink-0" />
          {problem === 'offline'
            ? (ar ? 'انقطع الاتصال: الأرقام المعروضة قد تكون قديمة' : 'Connection lost: the numbers shown may be out of date')
            : (ar ? 'شاشة الطلبات غير متاحة لهذا الحساب أو المتجر' : 'The order display is not available for this account or store')}
        </p>
      )}
      <main className="flex-1 min-h-0 flex flex-col md:flex-row gap-3">
        {column('preparing', ar ? 'قيد التحضير' : 'Preparing', 'bg-blue-600')}
        {column('ready', ar ? 'جاهز للاستلام' : 'Ready to collect', 'bg-emerald-600')}
      </main>
    </div>
  );
};

export default OrderDisplay;
