import React, { useEffect, useRef } from 'react';
import { Printer, X } from 'lucide-react';
import { useDocumentViewer, printHtmlInSeparateWindow } from '../utils/documentViewer';
import { useLanguage } from '../context/LanguageContext';

/** Full-screen preview of the generated document (invoice, voucher, report). Nothing prints until the user presses the button. */
export const DocumentViewer: React.FC = () => {
  const { doc, close } = useDocumentViewer();
  const { language } = useLanguage();
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!doc) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doc, close]);

  if (!doc) return null;
  // Print from a separate window that holds only the document (see printHtmlInSeparateWindow).
  const print = () => { if (!printHtmlInSeparateWindow(doc.html)) { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); } };

  return (
    <div className="fixed inset-0 z-[300] bg-black/70 backdrop-blur-sm flex flex-col font-cairo" role="dialog" aria-label={doc.title}>
      <div className="flex items-center justify-between gap-3 px-4 py-3 bg-surface border-b border-cardAccent">
        <h3 className="font-black text-textPrimary truncate">{doc.title}</h3>
        <div className="flex items-center gap-2">
          <button onClick={print} className="flex items-center gap-2 bg-primary text-background px-5 py-2 rounded-xl font-black text-sm">
            <Printer size={18} /> {language === 'ar' ? 'طباعة / حفظ PDF' : 'Print / Save PDF'}
          </button>
          <button onClick={close} aria-label={language === 'ar' ? 'إغلاق' : 'Close'} className="p-2 rounded-xl bg-background text-secondary hover:text-textPrimary"><X size={20} /></button>
        </div>
      </div>
      <div className="flex-1 overflow-auto p-3 sm:p-6 flex justify-center">
        <iframe
          ref={frame}
          title={doc.title}
          srcDoc={doc.html}
          className="bg-white rounded-lg shadow-2xl h-full"
          style={{ width: doc.width === 'thermal' ? '340px' : 'min(100%, 900px)', maxWidth: '100%' }}
        />
      </div>
    </div>
  );
};
