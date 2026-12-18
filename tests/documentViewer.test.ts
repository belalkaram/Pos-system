import { describe, it, expect } from 'vitest';
import { presentDocument, useDocumentViewer } from '../utils/documentViewer';

describe('document viewer', () => {
  it('presentDocument opens the viewer without printing; close clears it', () => {
    presentDocument('<p>x</p>', 'فاتورة', 'thermal');
    expect(useDocumentViewer.getState().doc).toEqual({ html: '<p>x</p>', title: 'فاتورة', width: 'thermal' });
    useDocumentViewer.getState().close();
    expect(useDocumentViewer.getState().doc).toBeNull();
  });
});

describe('printHtmlInSeparateWindow', () => {
  it('writes only the document into a new window and prints that window', async () => {
    const { printHtmlInSeparateWindow } = await import('../utils/documentViewer');
    const calls: string[] = [];
    const fakeWin: any = {
      document: { readyState: 'complete', open: () => calls.push('open'), write: (h: string) => calls.push(`write:${h}`), close: () => calls.push('close') },
      focus: () => calls.push('focus'),
      print: () => calls.push('print'),
      addEventListener: () => {},
    };
    (globalThis as any).window = { open: (url: string, target: string) => { calls.push(`window.open:${url}:${target}`); return fakeWin; } };
    try {
      expect(printHtmlInSeparateWindow('<html>INVOICE</html>')).toBe(true);
      expect(calls.slice(0, 4)).toEqual(['window.open::_blank', 'open', 'write:<html>INVOICE</html>', 'close']);
      await new Promise((r) => setTimeout(r, 200));
      expect(calls).toContain('print');
    } finally {
      delete (globalThis as any).window;
    }
  });

  it('returns false when the browser blocks the window', async () => {
    const { printHtmlInSeparateWindow } = await import('../utils/documentViewer');
    (globalThis as any).window = { open: () => null };
    try {
      expect(printHtmlInSeparateWindow('<p>x</p>')).toBe(false);
    } finally {
      delete (globalThis as any).window;
    }
  });
});
