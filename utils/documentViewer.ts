import { create } from 'zustand';

export interface ViewerDoc { html: string; title: string; width: 'a4' | 'thermal' }
interface ViewerState { doc: ViewerDoc | null; open: (d: ViewerDoc) => void; close: () => void }

/** Global document viewer: invoices/reports open in an in-app PDF-style preview; printing is an explicit button. */
export const useDocumentViewer = create<ViewerState>((set) => ({
  doc: null,
  open: (doc) => set({ doc }),
  close: () => set({ doc: null }),
}));

export const presentDocument = (html: string, title: string, width: ViewerDoc['width'] = 'a4'): void =>
  useDocumentViewer.getState().open({ html, title, width });

/**
 * Prints a generated document from its own window, not from the preview iframe.
 * Printing an iframe inside the app page could also pick up the app's layout (overlay, header, sidebar),
 * so the document is written into a blank window and only that window is printed.
 * Returns false when the browser blocked the window.
 */
export function printHtmlInSeparateWindow(html: string): boolean {
  const w = window.open('', '_blank', 'width=900,height=700');
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  const go = () => setTimeout(() => { w.focus(); w.print(); }, 150);
  if (w.document.readyState === 'complete') go();
  else w.addEventListener('load', go);
  w.onafterprint = () => w.close();
  return true;
}
