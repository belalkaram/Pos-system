import { describe, expect, it } from 'vitest';
import { toCsv } from '../utils/csv';
import { printPurchaseInvoice } from '../utils/printService';
import { useDocumentViewer } from '../utils/documentViewer';

describe('CSV export', () => {
  it('neutralises spreadsheet formulas and keeps quotes and numbers intact', () => {
    const csv = toCsv([{ name: '=HYPERLINK("http://evil","x")', note: '+1', phone: '@cmd', total: -5, text: 'a "b", c' }]);
    expect(csv.split('\n')).toEqual([
      'name,note,phone,total,text',
      `"'=HYPERLINK(""http://evil"",""x"")","'+1","'@cmd","-5","a ""b"", c"`,
    ]);
  });
});

describe('printed documents', () => {
  it('escape quantities and prices that arrive as text', () => {
    const bad = '<img src=x onerror=alert(1)>';
    printPurchaseInvoice({
      invoiceNumber: '1', date: '2026-12-01', supplierName: bad, totalAmount: 10, paymentMethod: 'cash', currency: 'SAR',
      items: [{ name: bad, quantity: bad as any, price: bad as any, total: bad as any }],
      settings: { restaurantNameAr: bad } as any,
    });
    expect(useDocumentViewer.getState().doc!.html).not.toContain('<img src=x');
  });
});
