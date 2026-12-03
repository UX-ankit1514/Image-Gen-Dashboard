/**
 * Excel workbooks (.xlsx, .xls) with SheetJS Community Edition, loaded on demand (read.ts imports this
 * file only for a workbook), so the parser stays out of the first page load.
 *
 * SheetJS 0.20.3 comes from the SheetJS CDN, its official distribution: the `xlsx` package on the npm
 * registry stopped at 0.18.5, which has a prototype-pollution bug (CVE-2023-30533, fixed in 0.19.3)
 * and a ReDoS (CVE-2024-22363, fixed in 0.20.2). One library reads .xlsx and the older .xls, and it
 * keeps each cell's displayed text, so "12,500" and "001" arrive as the sheet shows them.
 */
import * as XLSX from 'xlsx';
import type { RawRow, SheetBook, SheetTable } from './mapping';

/** Columns read per sheet: well past any real copy sheet, short of a sheet formatted out to XFD. */
const MAX_COLUMNS = 100;

const pad = (n: number) => String(n).padStart(2, '0');

/** A date serial as ISO text (2026-12-03, or 2026-12-03 14:30): the same in every locale and time zone. */
function dateText(serial: number, date1904: boolean) {
  const p = XLSX.SSF.parse_date_code(serial, { date1904 });
  if (!p) return String(serial);
  const time = `${pad(p.H)}:${pad(p.M)}`;
  if (serial < 1) return time;
  const day = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  return p.H || p.M ? `${day} ${time}` : day;
}

/** What a cell holds, as text: strings as typed; numbers as displayed ("12,500", "15%", "001");
 *  dates as ISO; TRUE/FALSE; errors (#N/A) and blanks as nothing. */
export function cellText(cell: XLSX.CellObject, date1904 = false): string {
  switch (cell.t) {
    case 's': return String(cell.v ?? '');
    case 'n':
      if (typeof cell.v === 'number' && cell.z && XLSX.SSF.is_date(cell.z)) return dateText(cell.v, date1904);
      return cell.w ?? String(cell.v ?? '');
    case 'd': return cell.v instanceof Date ? cell.v.toISOString().slice(0, 10) : String(cell.v ?? '');
    case 'b': return cell.v ? 'TRUE' : 'FALSE';
    case 'e': case 'z': return '';
    default: return cell.w ?? String(cell.v ?? '');
  }
}

function table(name: string, ws: XLSX.WorkSheet, date1904: boolean): SheetTable {
  if (!ws?.['!ref']) return { name, rows: [], totalRows: 0, truncated: false };
  const range = XLSX.utils.decode_range(ws['!ref']);
  const full = ws['!fullref'] ? XLSX.utils.decode_range(ws['!fullref']) : range;
  const lastCol = Math.min(range.e.c, MAX_COLUMNS - 1);
  const rows: RawRow[] = [];
  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells: string[] = [];
    let links: Record<number, string> | undefined;
    // from column A, so column letters match the sheet even when its data starts further right
    for (let c = 0; c <= lastCol; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
      cells.push(cell ? cellText(cell, date1904) : '');
      const target = cell?.l?.Target;
      if (target && /^https?:\/\//i.test(target)) (links ??= {})[c] = target;
    }
    while (cells.length && !cells[cells.length - 1]) cells.pop();
    rows.push(links ? { row: r + 1, cells, links } : { row: r + 1, cells });
  }
  return { name, rows, totalRows: full.e.r + 1, truncated: full.e.r > range.e.r };
}

export function readWorkbook(file: string, bytes: Uint8Array, maxRows: number): SheetBook {
  let wb: XLSX.WorkBook;
  try {
    // cellNF keeps number formats (to tell dates from numbers); sheetRows bounds the work on huge sheets
    wb = XLSX.read(bytes, { type: 'array', cellNF: true, cellDates: false, cellHTML: false, sheetRows: maxRows, WTF: false });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/password|encrypt/i.test(msg)) throw new Error('This workbook is password-protected. Save a copy without the password, then choose that.');
    throw new Error('This file could not be read as a spreadsheet. Save it from Excel as .xlsx or .csv and try again.');
  }
  const date1904 = !!wb.Workbook?.WBProps?.date1904;
  return {
    file, kind: /\.xls$/i.test(file) ? 'xls' : 'xlsx',
    sheets: wb.SheetNames.map((n) => table(n, wb.Sheets[n], date1904)),
  };
}
