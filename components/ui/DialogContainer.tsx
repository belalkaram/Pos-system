import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, MessageSquare, X } from 'lucide-react';
import { useDialogStore } from '../../store/dialogStore';
import { useLanguage } from '../../context/LanguageContext';

export const DialogContainer: React.FC = () => {
  const { current, closeCurrent } = useDialogStore();
  const { dir, language } = useLanguage();
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (current?.kind === 'prompt') {
      setValue(current.defaultValue);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [current]);

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (current.kind === 'confirm') current.resolve(false);
        else current.resolve(null);
        closeCurrent();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, closeCurrent]);

  if (!current) return null;

  const cancel = () => {
    if (current.kind === 'confirm') current.resolve(false);
    else current.resolve(null);
    closeCurrent();
  };

  const accept = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (current.kind === 'confirm') current.resolve(true);
    else current.resolve(value);
    closeCurrent();
  };

  const isDanger = current.kind === 'confirm' && current.danger;

  return (
    <div
      className="fixed inset-0 z-[290] flex items-center justify-center p-4 font-cairo animate-in fade-in duration-150"
      dir={dir}
      role="dialog"
      aria-modal="true"
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={cancel} />
      <form
        onSubmit={accept}
        className="relative z-10 w-full max-w-md bg-surface border border-cardAccent rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
      >
        <div className="p-5 flex items-start gap-3.5 border-b border-cardAccent/70">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
              isDanger
                ? 'bg-red-500/15 text-red-500 border border-red-500/25'
                : current.kind === 'prompt'
                  ? 'bg-primary/15 text-primary border border-primary/25'
                  : 'bg-accentBlue/15 text-accentBlue border border-accentBlue/25'
            }`}
          >
            {isDanger ? <AlertTriangle size={22} /> : current.kind === 'prompt' ? <MessageSquare size={22} /> : <HelpCircle size={22} />}
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-base font-black text-textPrimary">{current.title}</h3>
            <p className="text-sm font-bold text-secondary mt-1 leading-relaxed whitespace-pre-line break-words">
              {current.message}
            </p>
          </div>
          <button
            type="button"
            onClick={cancel}
            aria-label={language === 'ar' ? 'إغلاق' : 'Close'}
            className="text-secondary hover:text-textPrimary transition-colors p-1 shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {current.kind === 'prompt' && (
          <div className="px-5 pt-4">
            <input
              ref={inputRef}
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={current.placeholder}
              className="w-full px-3.5 py-2.5 bg-background border border-cardAccent rounded-xl text-textPrimary font-bold text-sm focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>
        )}

        <div className="p-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            autoFocus={isDanger}
            onClick={cancel}
            className="px-5 py-2.5 rounded-xl border border-cardAccent bg-background/60 text-secondary hover:text-textPrimary font-black text-xs transition-colors"
          >
            {current.cancelLabel}
          </button>
          <button
            type="submit"
            autoFocus={current.kind === 'confirm' && !isDanger}
            className={`px-5 py-2.5 rounded-xl font-black text-xs transition-all active:scale-95 ${
              isDanger
                ? 'bg-red-500 text-white hover:bg-red-600'
                : 'bg-primary text-background hover:opacity-95'
            }`}
          >
            {current.confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
};

