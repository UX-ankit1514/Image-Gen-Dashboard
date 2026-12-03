/**
 * CSV and TSV, read without the spreadsheet library: quoted cells with commas and line breaks, ""
 * escapes, CRLF, a byte-order mark, Excel's `sep=;` line, and comma / semicolon / tab files (Excel
 * in many locales saves CSV with semicolons). Every cell stays text exactly as typed, so "001" stays
 * "001" and "1/2/2026" isn't turned into a date.
 */
import type { SheetBook } from './mapping';

/** Bytes → text: UTF-8 (with or without BOM), UTF-16 with a BOM, else Windows-1252 (older Excel CSVs). */
export function decodeText(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** The delimiter the first line uses most (outside quotes): comma, semicolon, tab or pipe. */
export function sniffDelimiter(text: string) {
  const counts = new Map<string, number>([[',', 0], [';', 0], ['\t', 0], ['|', 0]]);
  let q = false;
  for (let i = 0; i < text.length && i < 64_000; i++) {
    const ch = text[i];
    if (ch === '"') q = !q;
    else if (!q && (ch === '\n' || ch === '\r')) break;
    else if (!q && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  let best = ',';
  for (const [d, n] of counts) if (n > counts.get(best)!) best = d;
  return best;
}

/** RFC 4180 records (a quoted cell may hold the delimiter, quotes and line breaks). */
export function parseCsv(input: string, maxRows = Infinity): { rows: string[][]; more: boolean } {
  let text = input.replace(/^﻿/, '');
  const sep = /^sep=(.)\r?\n/i.exec(text);
  const delim = sep ? sep[1] : sniffDelimiter(text);
  if (sep) text = text.slice(sep[0].length);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let started = false;   // the current cell has a character (a quote only opens a cell that is still empty)
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && !started) { quoted = true; started = true; continue; }
    if (ch === delim) { row.push(cell); cell = ''; started = false; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      started = false;
      if (rows.length >= maxRows) return { rows, more: i + 1 < text.length };
      continue;
    }
    cell += ch;
    started = true;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return { rows, more: false };
}

/** A CSV file as a one-sheet book, named after the file. Row numbers are records, as Excel shows them. */
export function csvBook(file: string, bytes: Uint8Array, maxRows: number): SheetBook {
  const { rows, more } = parseCsv(decodeText(bytes), maxRows);
  return {
    file, kind: 'csv',
    sheets: [{
      name: file.replace(/\.[a-z0-9]+$/i, ''),
      rows: rows.map((cells, i) => ({ row: i + 1, cells })),
      totalRows: rows.length, truncated: more,
    }],
  };
}
