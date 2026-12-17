
import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AUTH_ERRORS } from '../security/authClient';
import { Lock, User, Terminal, Store, Globe } from 'lucide-react';

const AUTH_ERRORS_EN: Record<string, string> = {
  INVALID: 'Invalid username or password',
  LOCKED: 'Account temporarily locked due to repeated failed attempts',
  SETUP_REQUIRED: 'Admin account setup is required first',
  ALREADY_SETUP: 'System is already set up',
  NO_BRIDGE: 'Could not connect to secure application core',
  NETWORK: 'Could not connect to server; check your internet connection',
  RATE_LIMITED: 'Too many attempts, please wait and try again',
  TENANT_REQUIRED: 'Please enter store code',
};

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
  const { t, language, setLanguage } = useLanguage();
  const ar = language === 'ar';
  const navigate = useNavigate();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      let r;
      if (mode === 'setup') {
        if (password !== confirm) {
          setError(ar ? 'كلمتا المرور غير متطابقتين' : 'Passwords do not match');
          return;
        }
        r = await setupAdmin(username, password);
      } else if (mode === 'change') {
        if (newPassword !== confirm) {
          setError(ar ? 'كلمتا المرور غير متطابقتين' : 'Passwords do not match');
          return;
        }
        r = await changePassword(password, newPassword);
      } else {
        if (isWeb && !store.trim()) {
          setError(ar ? 'أدخل رمز المتجر' : 'Please enter store code');
          return;
        }
        r = await login(username, password, isWeb ? store.trim() : undefined);
      }
      if (r.ok) {
        setPassword(''); setConfirm(''); setNewPassword('');
        // after a password change the session no longer requires it: go in (the route guard picks the home page)
        navigate('/');
      } else {
        const wait = r.code === 'LOCKED' && r.retryAfterMs
          ? ` (${Math.ceil(r.retryAfterMs / 60000)} ${ar ? 'دقيقة' : 'min'})`
          : '';
        const baseError = ar
          ? (r.reason || AUTH_ERRORS[r.code] || 'تعذر إكمال العملية')
          : (AUTH_ERRORS_EN[r.code] || r.reason || 'Could not complete operation');
        setError(baseError + wait);
      }
    } catch (err) {
      setError(ar ? 'حدث خطأ أثناء تسجيل الدخول' : 'An error occurred during sign in');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh bg-background flex items-center justify-center p-4 sm:p-4 font-cairo relative overflow-x-hidden">
      {/* Decorative Background Elements */}
      <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-primary/5 rounded-full blur-[100px] pointer-events-none" />
      <div className="absolute bottom-0 left-0 w-[500px] h-[500px] bg-accentBlue/5 rounded-full blur-[100px] pointer-events-none" />

      {/* Top Corner Language Switcher */}
      <button
        type="button"
        onClick={() => setLanguage(ar ? 'en' : 'ar')}
        aria-label={ar ? 'Switch to English' : 'التبديل للعربية'}
        className="absolute top-4 end-4 z-20 inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-surface border border-cardAccent text-textPrimary hover:border-primary/50 hover:text-primary transition-all text-xs font-black shadow-sm"
      >
        <Globe size={15} />
        <span>{ar ? 'EN' : 'AR'}</span>
      </button>

      <div className="bg-surface rounded-3xl border border-cardAccent w-full max-w-[480px] overflow-hidden shadow-2xl relative z-10">
        <div className="p-4 sm:p-6 text-center">
          <div className="w-14 h-14 bg-primary/10 rounded-2xl flex items-center justify-center mx-auto mb-4 text-primary shadow-xl border border-primary/20 glow-primary">
            <Terminal size={40} />
          </div>
          <h2 className="text-2xl font-black text-textPrimary mb-2 tracking-tight">
            {ar ? 'برنامج المحاسب' : 'Smart Accountant'}
          </h2>
          <p className="text-secondary font-bold text-sm uppercase tracking-widest">
            {mode === 'setup'
              ? (ar ? 'الإعداد الأول: أنشئ حساب المدير' : 'Initial Setup: Create Admin Account')
              : mode === 'change'
                ? (ar ? 'يجب تغيير كلمة المرور قبل المتابعة' : 'Password change required before continuing')
                : t('signInMsg')}
          </p>
          {isDemoMode && (
            <p className="mt-3 text-xs font-black text-yellow-500 bg-yellow-500/10 border border-yellow-500/20 rounded-xl p-2">
              {ar
                ? 'وضع المتصفح — بياناتك محفوظة على هذا المتصفح فقط (لا خادم مركزي). للاستخدام المتعدد الأجهزة والحماية الكاملة استخدم تطبيق سطح المكتب.'
                : 'Browser Demo Mode — data is stored locally in this browser only (no central server). Use the desktop app for multi-device sync and full security.'}
            </p>
          )}
        </div>

        <form onSubmit={handleLogin} className="px-6 sm:px-12 pb-6 space-y-4">
          {error && (
            <div className="bg-red-500/10 text-red-500 border border-red-500/20 p-4 rounded-2xl text-xs text-center font-black">
              {error}
            </div>
          )}

          {isWeb && mode === 'login' && (<div className="space-y-2">
            <label htmlFor="store-code" className="text-xs font-black text-secondary uppercase tracking-widest block ms-2">
              {ar ? 'رمز المتجر' : 'Store Code'}
            </label>
            <div className="relative">
              <Store className="absolute start-4 top-1/2 -translate-y-1/2 text-secondary pointer-events-none" size={20} />
              <input
                id="store-code"
                type="text"
                dir="ltr"
                value={store}
                onChange={(e) => setStore(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                className="w-full ps-12 pe-4 py-2.5 bg-background border border-cardAccent rounded-2xl focus:outline-none focus:ring-1 focus:ring-primary/50 transition-all font-bold text-textPrimary placeholder:text-secondary/50 text-start"
                placeholder={ar ? 'مثال: my-store' : 'my-store'}
                autoComplete="organization"
                maxLength={32}
              />
            </div>
          </div>)}

          {mode !== 'change' && (<div className="space-y-2">
            <label className="text-xs font-black text-secondary uppercase tracking-widest block ms-2">
              {mode === 'login' && isWeb
                ? (ar ? 'اسم المستخدم أو البريد الإلكتروني' : 'Username or Email')
                : t('username')}
            </label>
            <div className="relative">
              <User className="absolute start-4 top-1/2 -translate-y-1/2 text-secondary pointer-events-none" size={20} />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full ps-12 pe-4 py-2.5 bg-background border border-cardAccent rounded-2xl focus:outline-none focus:ring-1 focus:ring-primary/50 transition-all font-bold text-textPrimary placeholder:text-secondary/50"
                placeholder={mode === 'login' && isWeb
                  ? (ar ? 'أدخل اسم المستخدم أو البريد الإلكتروني' : 'Enter username or email')
                  : (ar ? 'أدخل اسم المستخدم' : 'Enter username')}
                autoComplete="username"
              />
            </div>
          </div>)}

          <div className="space-y-2">
            <label className="text-xs font-black text-secondary uppercase tracking-widest block ms-2">
              {mode === 'change'
                ? (ar ? 'كلمة المرور الحالية' : 'Current Password')
                : mode === 'setup'
                  ? (ar ? 'كلمة المرور الجديدة (8 أحرف على الأقل)' : 'New Password (at least 8 characters)')
                  : t('password')}
            </label>
            <div className="relative">
              <Lock className="absolute start-4 top-1/2 -translate-y-1/2 text-secondary pointer-events-none" size={20} />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full ps-12 pe-4 py-2.5 bg-background border border-cardAccent rounded-2xl focus:outline-none focus:ring-1 focus:ring-primary/50 transition-all font-bold text-textPrimary placeholder:text-secondary/50"
                placeholder="••••••••"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </div>
          </div>

          {mode === 'change' && (
            <div className="space-y-2">
              <label className="text-xs font-black text-secondary uppercase tracking-widest block ms-2">
                {ar ? 'كلمة المرور الجديدة (8 أحرف على الأقل)' : 'New Password (at least 8 characters)'}
              </label>
              <input placeholder={language === 'ar' ? "كلمة المرور الجديدة (8 أحرف على الأقل)" : "New password (min 8 characters)"} type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password"
                className="w-full px-4 py-2.5 bg-background border border-cardAccent rounded-2xl font-bold text-textPrimary" />
            </div>
          )}
          {mode !== 'login' && (
            <div className="space-y-2">
              <label className="text-xs font-black text-secondary uppercase tracking-widest block ms-2">
                {ar ? 'تأكيد كلمة المرور' : 'Confirm Password'}
              </label>
              <input placeholder={language === 'ar' ? "أعد كتابة كلمة المرور" : "Re-enter password"} type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password"
                className="w-full px-4 py-2.5 bg-background border border-cardAccent rounded-2xl font-bold text-textPrimary" />
            </div>
          )}

          <button
            disabled={loading || isLoading}
            className={`w-full bg-primary text-background py-3 rounded-2xl font-black text-lg shadow-xl glow-primary hover:scale-[1.02] transition-all active:scale-95 mt-6 ${loading ? 'opacity-70 cursor-wait' : ''}`}
          >
            {loading
              ? '...'
              : mode === 'setup'
                ? (ar ? 'إنشاء الحساب والدخول' : 'Create Account & Sign In')
                : mode === 'change'
                  ? (ar ? 'تغيير كلمة المرور' : 'Change Password')
                  : t('signIn')}
          </button>

          {mode === 'change' && (
            <p className="text-center text-xs font-bold text-secondary pt-4">
              <button type="button" onClick={() => logout()} className="underline hover:text-primary">
                {ar ? 'الدخول بحساب أو متجر آخر' : 'Sign in with another account or store'}
              </button>
            </p>
          )}

          {isWeb && mode === 'login' && (
            <p className="text-center text-xs font-bold text-secondary pt-4">
              <a href="#/platform" className="underline hover:text-primary">
                {ar ? 'دخول إدارة المنصة' : 'Platform Admin Login'}
              </a>
            </p>
          )}

          <p className="text-center text-xs font-black text-secondary pt-8 opacity-30">
            {ar ? 'الإصدار 2.5 • نظام المحاسبة المتقدم' : 'V 2.5 PREMIUM ACCOUNTING SYSTEM'}
          </p>

        </form>
      </div>
    </div>
  );
};

export default Login;
