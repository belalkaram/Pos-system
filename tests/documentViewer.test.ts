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
