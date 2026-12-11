
import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AUTH_ERRORS } from '../security/authClient';
import { Lock, User, Terminal, Store } from 'lucide-react';

const Login: React.FC = () => {
  const [searchParams] = useSearchParams();
  const [username, setUsername] = useState(() => searchParams.get('username')?.trim() || '');
  const [store, setStore] = useState(() => {
    const fromQuery = searchParams.get('store')?.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (fromQuery) return fromQuery;
    try { return localStorage.getItem('web_last_store') || ''; } catch { return ''; }
  });
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const { login, logout, setupAdmin, changePassword, needsSetup, isAuthenticated, mustChangePassword, isDemoMode, isLoading, isWeb } = useAuth();
  const mode: 'setup' | 'change' | 'login' = needsSetup ? 'setup' : (isAuthenticated && mustChangePassword) ? 'change' : 'login';
  const { t } = useLanguage();
  const navigate = useNavigate();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      let r;
      if (mode === 'setup') {
        if (password !== confirm) { setError('كلمتا المرور غير متطابقتين'); return; }
        r = await setupAdmin(username, password);
      } else if (mode === 'change') {
        if (newPassword !== confirm) { setError('كلمتا المرور غير متطابقتين'); return; }
        r = await changePassword(password, newPassword);
      } else {
        if (isWeb && !store.trim()) { setError('أدخل رمز المتجر'); return; }
        r = await login(username, password, isWeb ? store.trim() : undefined);
      }
      if (r.ok) {
        setPassword(''); setConfirm(''); setNewPassword('');
        // after a password change the session no longer requires it: go in (the route guard picks the home page)
        navigate('/');
      } else {
        const wait = r.code === 'LOCKED' && r.retryAfterMs ? ` (${Math.ceil(r.retryAfterMs / 60000)} دقيقة)` : '';
        setError((r.reason || AUTH_ERRORS[r.code] || 'تعذر إكمال العملية') + wait);
      }
    } catch (err) {
      setError('حدث خطأ أثناء تسجيل الدخول');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-background flex items-center justify-center p-4 sm:p-4 font-cairo relative overflow-x-hidden">
      {/* Decorative Background Elements */}
      <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-primary/5 rounded-full blur-[100px] pointer-events-none" />
      <div className="absolute bottom-0 left-0 w-[500px] h-[500px] bg-accentBlue/5 rounded-full blur-[100px] pointer-events-none" />

      <div className="bg-surface rounded-3xl border border-white/5 w-full max-w-[480px] overflow-hidden shadow-2xl relative z-10">
        <div className="p-4 sm:p-6 text-center">
          <div className="w-14 h-14 bg-primary/10 rounded-2xl flex items-center justify-center mx-auto mb-4 text-primary shadow-xl border border-primary/20 glow-primary">
            <Terminal size={40} />
          </div>
          <h2 className="text-2xl font-black text-white mb-2 tracking-tight">برنامج المحاسب</h2>
          <p className="text-secondary font-bold text-sm uppercase tracking-widest">
            {mode === 'setup' ? 'الإعداد الأول: أنشئ حساب المدير' : mode === 'change' ? 'يجب تغيير كلمة المرور قبل المتابعة' : t('signInMsg')}
          </p>
          {isDemoMode && (
            <p className="mt-3 text-xs font-black text-yellow-500 bg-yellow-500/10 border border-yellow-500/20 rounded-xl p-2">
              وضع المتصفح — بياناتك محفوظة على هذا المتصفح فقط (لا خادم مركزي). للاستخدام المتعدد الأجهزة والحماية الكاملة استخدم تطبيق سطح المكتب.
            </p>
          )}
        </div>

        <form onSubmit={handleLogin} className="px-12 pb-6 space-y-4">
          {error && (
            <div className="bg-red-500/10 text-red-500 border border-red-500/20 p-4 rounded-2xl text-xs text-center font-black">
              {error}
            </div>
          )}

          {isWeb && mode === 'login' && (<div className="space-y-2">
            <label htmlFor="store-code" className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">رمز المتجر</label>
            <div className="relative">
              <Store className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={20} />
              <input
                id="store-code"
                type="text"
                dir="ltr"
                value={store}
                onChange={(e) => setStore(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                className="w-full pr-12 pl-4 py-2.5 bg-background border border-white/5 rounded-2xl focus:outline-none focus:ring-1 focus:ring-primary/50 transition-all font-bold text-white placeholder:text-secondary/50 text-right"
                placeholder="my-store"
                autoComplete="organization"
                maxLength={32}
              />
            </div>
          </div>)}

          {mode !== 'change' && (<div className="space-y-2">
            <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">
              {mode === 'login' && isWeb ? 'اسم المستخدم أو البريد الإلكتروني' : t('username')}
            </label>
            <div className="relative">
              <User className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={20} />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full pr-12 pl-4 py-2.5 bg-background border border-white/5 rounded-2xl focus:outline-none focus:ring-1 focus:ring-primary/50 transition-all font-bold text-white placeholder:text-secondary/50"
                placeholder={mode === 'login' && isWeb ? 'أدخل اسم المستخدم أو البريد الإلكتروني' : 'أدخل اسم المستخدم'}
                autoComplete="username"
              />
            </div>
          </div>)}

          <div className="space-y-2">
            <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">{mode === 'change' ? 'كلمة المرور الحالية' : mode === 'setup' ? 'كلمة المرور الجديدة (8 أحرف على الأقل)' : t('password')}</label>
            <div className="relative">
              <Lock className="absolute right-4 top-1/2 -translate-y-1/2 text-secondary" size={20} />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pr-12 pl-4 py-2.5 bg-background border border-white/5 rounded-2xl focus:outline-none focus:ring-1 focus:ring-primary/50 transition-all font-bold text-white placeholder:text-secondary/50"
                placeholder="••••••••"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </div>
          </div>

          {mode === 'change' && (
            <div className="space-y-2">
              <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">كلمة المرور الجديدة (8 أحرف على الأقل)</label>
              <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password"
                className="w-full px-4 py-2.5 bg-background border border-white/5 rounded-2xl font-bold text-white" />
            </div>
          )}
          {mode !== 'login' && (
            <div className="space-y-2">
              <label className="text-xs font-black text-secondary uppercase tracking-widest block mr-2">تأكيد كلمة المرور</label>
              <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password"
                className="w-full px-4 py-2.5 bg-background border border-white/5 rounded-2xl font-bold text-white" />
            </div>
          )}

          <button
            disabled={loading || isLoading}
            className={`w-full bg-primary text-background py-3 rounded-2xl font-black text-lg shadow-xl glow-primary hover:scale-[1.02] transition-all active:scale-95 mt-6 ${loading ? 'opacity-70 cursor-wait' : ''}`}
          >
            {loading ? '...' : mode === 'setup' ? 'إنشاء الحساب والدخول' : mode === 'change' ? 'تغيير كلمة المرور' : t('signIn')}
          </button>

          {mode === 'change' && (
            <p className="text-center text-xs font-bold text-secondary pt-4">
              <button type="button" onClick={() => logout()} className="underline hover:text-primary">الدخول بحساب أو متجر آخر</button>
            </p>
          )}

          {isWeb && mode === 'login' && (
            <p className="text-center text-xs font-bold text-secondary pt-4">
              <a href="#/platform/login" className="underline hover:text-primary">دخول إدارة المنصة</a>
            </p>
          )}

          <p className="text-center text-xs font-black text-secondary pt-8 opacity-30">
            V 2.5 PREMIUM ACCOUNTING SYSTEM
          </p>

        </form>
      </div>
    </div>
  );
};

export default Login;
