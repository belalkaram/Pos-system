// Dev-only page (#/login/demo): the local demo accounts per module and the Super Admin login.
// Data comes from the Vite dev server (/__dev/demo-accounts.json, reads .data/dev.env). Not part of the build.
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';
import { Copy, Eye, EyeOff, LogIn, ShieldCheck, Store } from 'lucide-react';
import { PUBLIC_DEMO_PASSWORD, PUBLIC_DEMO_STORES } from './demoPublic';

interface Sample { categories: number; items: number; inventory: number; customers: number; suppliers: number; tables: number }
interface StoreAccount { vertical: string; slug: string; name: string; moduleLabelAr: string; moduleLabelEn: string; username: string; password: string; sample?: Sample }
interface DemoAccounts { superAdmin?: { email: string; password: string }; stores: StoreAccount[] }

// Dev server: real local accounts incl. Super Admin. Production build: only the public demo stores.
const IS_DEV = !!(import.meta as any).env?.DEV;

const MODULE_DESCRIPTION: Record<string, { ar: string; en: string }> = {
  restaurant: {
    ar: 'طاولات، قائمة طعام بمقاسات وإضافات، وصفات تخصم من المخزن، مطبخ',
    en: 'Tables, menu with sizes and add-ons, recipes that deduct stock, kitchen',
  },
  cafe: {
    ar: 'قائمة مشروبات وسندويتشات، وصفات بالبن والحليب، طاولات خارجية وداخلية',
    en: 'Drinks and sandwich menu, coffee and milk recipes, indoor and outdoor tables',
  },
  supermarket: {
    ar: 'أصناف بباركود، أوزان، أقسام، عملاء وموردون',
    en: 'Barcoded items, weighted goods, categories, customers and suppliers',
  },
};

const DemoLogin: React.FC = () => {
  const { language } = useLanguage();
  const ar = language === 'ar';
  const [data, setData] = useState<DemoAccounts | null>(null);
  const [error, setError] = useState('');
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState('');

  useEffect(() => {
    if (!IS_DEV) {
      setData({ stores: PUBLIC_DEMO_STORES.map((s) => ({ ...s, password: PUBLIC_DEMO_PASSWORD })) as unknown as StoreAccount[] });
      return;
    }
    fetch('/__dev/demo-accounts.json', { cache: 'no-store' })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        setData(body as DemoAccounts);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? '' : c)), 1500);
    } catch {
      setCopied('');
    }
  };

  const Secret = ({ id, value }: { id: string; value: string }) => (
    <div className="flex items-center gap-2">
      <code dir="ltr" className="flex-1 font-mono text-sm font-bold text-textPrimary bg-background border border-cardAccent rounded-xl px-3 py-2 overflow-x-auto">
        {shown[id] ? value : '•'.repeat(Math.min(Math.max(value.length, 8), 24))}
      </code>
      <button type="button" onClick={() => setShown((s) => ({ ...s, [id]: !s[id] }))} aria-label={ar ? 'إظهار/إخفاء' : 'Show/hide'}
        className="p-2 rounded-xl border border-cardAccent text-secondary hover:text-primary hover:border-primary/50">
        {shown[id] ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
      <button type="button" onClick={() => copy(id, value)} aria-label={ar ? 'نسخ' : 'Copy'}
        className="p-2 rounded-xl border border-cardAccent text-secondary hover:text-primary hover:border-primary/50">
        <Copy size={16} />
      </button>
      {copied === id && <span className="text-xs font-black text-green-500">{ar ? 'تم النسخ' : 'Copied'}</span>}
    </div>
  );

  const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="space-y-1">
      <div className="text-[11px] font-black text-secondary uppercase tracking-widest">{label}</div>
      {children}
    </div>
  );

  return (
    <div className="min-h-dvh bg-background font-cairo text-textPrimary p-4 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black">{ar ? 'حسابات التجربة' : 'Demo accounts'}</h1>
            <p className="text-sm text-secondary font-bold mt-1">
              {IS_DEV
                ? (ar ? 'للتطوير المحلي فقط — تظهر فقط على خادم التطوير (npm run dev:local)' : 'Local development only — shown only by the dev server (npm run dev:local)')
                : (ar ? 'حسابات تجريبية عامة ببيانات عينة. جرّب كما تشاء، ولا تُدخل بيانات حقيقية فقد تتغيّر أو تُمسح في أي وقت.' : 'Public demo accounts with sample data. Try anything, but never enter real data: it can change or be wiped at any time.')}
            </p>
          </div>
          <Link to="/login" className="text-sm font-black text-primary underline">{ar ? 'صفحة الدخول' : 'Sign-in page'}</Link>
        </header>

        {error && (
          <div className="bg-red-500/10 text-red-500 border border-red-500/20 p-4 rounded-2xl text-sm font-black">
            {ar ? 'تعذّر تحميل الحسابات: ' : 'Could not load accounts: '}{error}
          </div>
        )}

        {!data && !error && <div className="text-secondary font-bold">...</div>}

        {data && (
          <>
            {data.superAdmin && <section className="bg-surface rounded-3xl border border-cardAccent p-5 space-y-4">
              <div className="flex items-center gap-2 font-black">
                <ShieldCheck size={20} className="text-primary" />
                {ar ? 'لوحة إدارة المنصة (Super Admin)' : 'Platform console (Super Admin)'}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={ar ? 'البريد' : 'Email'}>
                  <code dir="ltr" className="block font-mono text-sm font-bold bg-background border border-cardAccent rounded-xl px-3 py-2">{data.superAdmin!.email}</code>
                </Field>
                <Field label={ar ? 'كلمة المرور' : 'Password'}>
                  <Secret id="superadmin" value={data.superAdmin!.password} />
                </Field>
              </div>
              <a href="#/platform" className="inline-flex items-center gap-2 bg-primary text-background px-5 py-2.5 rounded-2xl font-black text-sm hover:opacity-90">
                <LogIn size={16} />
                {ar ? 'الدخول إلى لوحة المنصة' : 'Open platform console'}
              </a>
            </section>}

            <section className="space-y-3">
              <h2 className="text-lg font-black flex items-center gap-2"><Store size={18} className="text-primary" />{ar ? 'المديولات (المتاجر التجريبية)' : 'Modules (demo stores)'}</h2>
              <div className="grid gap-4 md:grid-cols-3">
                {data.stores.map((s) => {
                  const desc = MODULE_DESCRIPTION[s.vertical];
                  const loginHref = `#/login?store=${encodeURIComponent(s.slug)}&username=${encodeURIComponent(s.username)}`;
                  return (
                    <article key={s.slug} className="bg-surface rounded-3xl border border-cardAccent p-5 flex flex-col gap-4">
                      <div>
                        <div className="text-lg font-black">{ar ? s.moduleLabelAr : s.moduleLabelEn}</div>
                        <div className="text-xs text-secondary font-bold mt-1">{desc ? (ar ? desc.ar : desc.en) : ''}</div>
                      </div>
                      <Field label={ar ? 'رمز المتجر' : 'Store code'}>
                        <code dir="ltr" className="block font-mono text-sm font-bold bg-background border border-cardAccent rounded-xl px-3 py-2">{s.slug}</code>
                      </Field>
                      <Field label={ar ? 'اسم المستخدم' : 'Username'}>
                        <code dir="ltr" className="block font-mono text-sm font-bold bg-background border border-cardAccent rounded-xl px-3 py-2">{s.username}</code>
                      </Field>
                      <Field label={ar ? 'كلمة المرور' : 'Password'}>
                        <Secret id={s.slug} value={s.password} />
                      </Field>
                      {s.sample && <ul className="text-xs font-bold text-secondary grid grid-cols-2 gap-1">
                        <li>{ar ? 'أصناف/وجبات' : 'Items'}: {s.sample!.items}</li>
                        <li>{ar ? 'فئات' : 'Categories'}: {s.sample!.categories}</li>
                        <li>{ar ? 'مواد خام' : 'Ingredients'}: {s.sample!.inventory}</li>
                        <li>{ar ? 'طاولات' : 'Tables'}: {s.sample!.tables}</li>
                        <li>{ar ? 'عملاء' : 'Customers'}: {s.sample!.customers}</li>
                        <li>{ar ? 'موردون' : 'Suppliers'}: {s.sample!.suppliers}</li>
                      </ul>}
                      <a href={loginHref} className="mt-auto inline-flex items-center justify-center gap-2 bg-primary text-background px-4 py-2.5 rounded-2xl font-black text-sm hover:opacity-90">
                        <LogIn size={16} />
                        {ar ? 'دخول إلى المتجر' : 'Sign in to store'}
                      </a>
                    </article>
                  );
                })}
              </div>
              <p className="text-xs text-secondary font-bold">
                {ar
                  ? 'زر "دخول" يملأ رمز المتجر واسم المستخدم فقط؛ انسخ كلمة المرور وألصقها. كلمة المرور لا تتغير بعد الدخول.'
                  : 'The sign-in button fills in the store code and username; paste the password. The password does not change after sign-in.'}
              </p>
            </section>
          </>
        )}
      </div>
    </div>
  );
};

export default DemoLogin;
