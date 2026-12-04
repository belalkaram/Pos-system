import { describe, it, expect } from 'vitest';
import { buildXlsx, readSheetRows, parseCsv, recordsToRows } from './spreadsheet';

describe('spreadsheet (exceljs)', () => {
  it('round-trips an xlsx workbook', async () => {
    const buf = await buildXlsx([{ name: 'Menu', rows: [['الاسم', 'السعر'], ['بيتزا', 100], ['عصير', '']] }]);
    const rows = await readSheetRows(buf, 'x.xlsx');
    expect(rows[0]).toEqual(['الاسم', 'السعر']);
    expect(rows[1]).toEqual(['بيتزا', 100]);
  });
  it('parses csv with quotes', () => {
    expect(parseCsv('a,"b,c",d\n1,2,3\n')).toEqual([['a', 'b,c', 'd'], ['1', '2', '3']]);
  });
  it('recordsToRows builds header + rows', () => {
    expect(recordsToRows([{ a: 1, b: 2 }])).toEqual([['a', 'b'], [1, 2]]);
  });
  it('rejects legacy xls', async () => {
    await expect(readSheetRows(new ArrayBuffer(1), 'a.xls')).rejects.toThrow();
  });
});
