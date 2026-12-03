/**
 * Reading the chosen file in the browser: nothing is uploaded until the rows are mapped and the
 * project is created. A CSV is parsed here; a workbook loads the spreadsheet library first (its own
 * chunk, only when a workbook is chosen).
 */
import { MAX_SHEET_ROWS } from '@acs/types';
import { csvBook } from './csv';
import type { SheetBook } from './mapping';

export const SHEET_ACCEPT = '.xlsx,.xlsm,.xls,.csv,.tsv,.txt';
const MAX_BYTES = 30 * 1024 * 1024;
/** Rows read per sheet: the import limit, plus room for a title block above the headers. */
export const READ_ROWS = MAX_SHEET_ROWS + 50;

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const isOle = (b: Uint8Array) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

/** File bytes → a book of text tables. Throws an Error whose message can be shown as it is. */
export async function readSheetBytes(file: string, bytes: Uint8Array): Promise<SheetBook> {
  const ext = file.split('.').pop()?.toLowerCase() ?? '';
  if (!bytes.length) throw new Error('This file is empty.');
  // by content first: a workbook renamed .csv still opens, and a CSV named .xlsx is caught
  if (isZip(bytes) || isOle(bytes) || ext === 'xls') {
    const { readWorkbook } = await import('./xlsx');
    return readWorkbook(file, bytes, READ_ROWS);
  }
  if (ext === 'xlsx' || ext === 'xlsm') throw new Error('This file is named .xlsx but isn’t an Excel workbook. Open it in Excel and save it again.');
  return csvBook(file, bytes, READ_ROWS);
}

export async function readSheetFile(file: File): Promise<SheetBook> {
  if (file.size > MAX_BYTES) throw new Error('This file is larger than 30 MB. Save only the sheet you need and try again.');
  return readSheetBytes(file.name, new Uint8Array(await file.arrayBuffer()));
}
