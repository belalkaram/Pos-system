// Spreadsheet helpers on top of exceljs (replaces the vulnerable `xlsx` package).
// exceljs is loaded lazily so it does not bloat the initial bundle.

export type Cell = string | number | boolean | null | undefined;
export interface SheetSpec { name: string; rows: Cell[][]; widths?: number[] }

/** Convert objects (like XLSX.utils.json_to_sheet input) into header + rows. */
export function recordsToRows(records: Record<string, Cell>[]): Cell[][] {
  if (records.length === 0) return [];
  const headers = Object.keys(records[0]);
  return [headers, ...records.map((r) => headers.map((h) => r[h]))];
}

function normalizeCell(v: any): Cell {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v) return normalizeCell(v.result);
    if (Array.isArray(v.richText)) return v.richText.map((t: any) => t.text).join('');
    if ('text' in v) return String(v.text);
    return '';
  }
  return v;
}

export async function buildXlsx(sheets: SheetSpec[]): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31));
    ws.views = [{ rightToLeft: true }];
    s.rows.forEach((r) => ws.addRow(r.map((c) => (c === undefined ? null : c))));
    if (s.widths) s.widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    if (s.rows.length) ws.getRow(1).font = { bold: true };
  }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

export async function downloadXlsx(filename: string, sheets: SheetSpec[]): Promise<void> {
  const buf = await buildXlsx(sheets);
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

/** Read the first sheet of an .xlsx (or a .csv) as an array of rows. Legacy .xls is not supported. */
export async function readSheetRows(buffer: ArrayBuffer, fileName: string): Promise<Cell[][]> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv')) return parseCsv(new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, ''));
  if (lower.endsWith('.xls')) throw new Error('صيغة .xls القديمة غير مدعومة، احفظ الملف بصيغة .xlsx أو .csv');
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const width = ws.columnCount;
  const out: Cell[][] = [];
  ws.eachRow({ includeEmpty: true }, (row) => {
    const vals: Cell[] = [];
    for (let c = 1; c <= width; c++) vals.push(normalizeCell(row.getCell(c).value));
    out.push(vals);
  });
  return out;
}
