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
