import React from 'react';
import { useToastStore, type ToastType } from '../../store/toastStore';
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';
import { useLanguageCode } from '../../context/LanguageContext';

const CONFIG: Record<ToastType, { icon: React.ReactNode; border: string; badge: string; bar: string }> = {
  success: {
    icon: <CheckCircle2 className="text-accentGreen" size={18} />,
    border: 'border-accentGreen/35',
    badge: 'bg-accentGreen/15',
    bar: 'bg-accentGreen',
  },
  error: {
    icon: <XCircle className="text-red-500" size={18} />,
    border: 'border-red-500/35',
    badge: 'bg-red-500/15',
    bar: 'bg-red-500',
  },
  warning: {
    icon: <AlertTriangle className="text-primary" size={18} />,
    border: 'border-primary/40',
    badge: 'bg-primary/15',
    bar: 'bg-primary',
  },
  info: {
    icon: <Info className="text-accentBlue" size={18} />,
    border: 'border-accentBlue/35',
    badge: 'bg-accentBlue/15',
    bar: 'bg-accentBlue',
  },
};

export const ToastContainer: React.FC = () => {
  const { toasts, removeToast } = useToastStore();
  const language = useLanguageCode();
  if (!toasts.length) return null;

  return (
    <div
      className="fixed bottom-6 left-6 z-[300] flex flex-col gap-3 pointer-events-none max-w-[min(92vw,400px)] font-cairo"
      dir={language === 'ar' ? 'rtl' : 'ltr'}
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const cfg = CONFIG[toast.type];
        return (
          <div
            key={toast.id}
            role={toast.type === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto relative overflow-hidden flex items-center gap-3.5 px-4 py-3.5 rounded-2xl border bg-surface/95 backdrop-blur-xl shadow-2xl animate-toast-in min-w-[290px] ${cfg.border}`}
          >
            <div className={`absolute inset-y-0 right-0 w-1 ${cfg.bar}`} />
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${cfg.badge}`}>
              {cfg.icon}
            </div>
            <p className="flex-1 text-xs sm:text-sm font-black text-textPrimary leading-relaxed whitespace-pre-line break-words">
              {toast.message}
            </p>
            <button
              type="button"
              onClick={() => removeToast(toast.id)}
              aria-label={language === 'ar' ? 'إغلاق التنبيه' : 'Close notification'}
              className="text-secondary hover:text-textPrimary transition-colors p-1 shrink-0"
            >
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
