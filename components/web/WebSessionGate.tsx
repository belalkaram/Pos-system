// Web only: after sign-in, load the store's localStorage-based modules from the server before any screen
// reads them (the Electron build does this at startup in index.tsx).
import React, { useEffect, useState } from 'react';
import type { WebBridge } from '../../services/web/webBridge';

export const WebSessionGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const bridge = (window as any).ipcRenderer as WebBridge | undefined;
    setState('loading');
    (async () => {
      try {
        await bridge?.startKv();
        if (!cancelled) setState('ready');
      } catch (e) {
        console.error('loading store data failed', e);
        if (!cancelled) setState('error');
      }
    })();
    return () => { cancelled = true; };
  }, [attempt]);

  if (state === 'ready') return <>{children}</>;
  return (
    <div className="min-h-dvh flex flex-col items-center justify-center gap-4 bg-background text-secondary font-cairo p-6 text-center" role="status" aria-live="polite">
      {state === 'loading' ? (
        <>
          <div className="w-10 h-10 rounded-full border-4 border-primary/30 border-t-primary animate-spin" />
          <p className="font-bold">جارٍ تحميل بيانات المتجر…</p>
        </>
      ) : (
        <>
          <p className="text-textPrimary font-black text-lg">تعذر تحميل بيانات المتجر</p>
          <p className="text-sm">تحقق من الاتصال بالإنترنت ثم أعد المحاولة.</p>
          <button type="button" onClick={() => setAttempt((a) => a + 1)} className="bg-primary text-background px-6 py-2 rounded-xl font-black">
            إعادة المحاولة
          </button>
        </>
      )}
    </div>
  );
};
