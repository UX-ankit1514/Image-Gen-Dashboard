/** Import from sheet: reading files, matching headers, and rows → card rows (see mapping.ts). */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { ImportSheetBody, MAX_SHEET_ROWS, SHEET_CHUNK } from '@acs/types';
import { decodeText, parseCsv } from './csv';
import { assign, autoMap, buildRows, columnsOf, detectHeaderRow, matchHeader, nameFromFile, splitHighlights, webUrl, type RawRow } from './mapping';
import { readSheetBytes } from './read';
import { cellText, readWorkbook } from './xlsx';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'tests', 'fixtures');
const rows = (...lines: string[][]): RawRow[] => lines.map((cells, i) => ({ row: i + 1, cells }));
const mapped = (r: RawRow[], header: number | null = detectHeaderRow(r)) => {
  const cols = columnsOf(r, header);
  return { cols, mapping: autoMap(cols), header };
};

describe('header names → fields', () => {
  it.each([
    ['Heading', 'heading'], ['Headline', 'heading'], ['Title', 'heading'], ['H1', 'heading'], ['Product name', 'heading'], ['Product Name*', 'heading'],
    ['New H1 (max 60 chars)', 'heading'], ['Final heading copy', 'heading'], ['Service', 'heading'],
    ['Subheading', 'subheading'], ['Sub-heading', 'subheading'], ['Key line', 'subheading'], ['Keyline text', 'subheading'], ['Tagline', 'subheading'],
    ['Card sub heading', 'subheading'], ['First line', 'subheading'],
    ['Country', 'country'], ['Market', 'country'],
    ['Category', 'category'], ['Service type', 'category'], ['Visa type', 'category'],
    ['Authority', 'authority'], ['Jurisdiction', 'authority'], ['Authority / Jurisdiction', 'authority'], ['Free Zone', 'authority'], ['Licensing authority', 'authority'],
    ['Highlights', 'highlights'], ['Highlight 2', 'highlights'], ['Key highlights', 'highlights'], ['Highlights & Benefits', 'highlights'], ['Benefit 1', 'highlights'],
    ['URL', 'url'], ['Page URL', 'url'], ['Link', 'url'], ['Product page', 'url'], ['Arnifi link', 'url'],
    ['Image prompt', 'imagePrompt'], ['Prompt', 'imagePrompt'], ['Photo brief', 'imagePrompt'], ['Image description (optional)', 'imagePrompt'],
    ['File name', 'slug'], ['Filename', 'slug'], ['Slug', 'slug'], ['URL slug', 'slug'], ['Image file name', 'slug'],
  ])('%s → %s', (header, field) => {
    expect(matchHeader(header)?.field).toBe(field);
  });

  it.each(['Notes', 'Price (AED)', 'Last updated', 'Description', 'Meta title', 'SEO title', 'Image URL', 'Image', 'Status', '', '   ', '2026'])('%j is not a card field', (header) => {
    expect(matchHeader(header)).toBeNull();
  });
});

describe('auto-mapping', () => {
  it('maps a typical listing sheet and ignores the rest', () => {
    const { cols, mapping } = mapped(rows(['Product name', 'Key line', 'Country', 'Category', 'Authority', 'Highlight 1', 'Highlight 2', 'Page URL', 'Image prompt', 'File name', 'Price', 'Notes'], ['A']));
    expect(cols.map((c) => mapping[c.index])).toEqual(['heading', 'subheading', 'country', 'category', 'authority', 'highlights', 'highlights', 'url', 'imagePrompt', 'slug', 'ignore', 'ignore']);
  });

  it('duplicate headers: one column per field, the others numbered and ignored', () => {
    const { cols, mapping } = mapped(rows(['Heading', 'Heading', 'Notes', '', 'Notes'], ['A', 'B', 'c', '', 'd']));
    expect(cols.map((c) => c.label)).toEqual(['Heading', 'Heading (2)', 'Notes', 'Notes (2)']);
    expect(cols.map((c) => mapping[c.index])).toEqual(['heading', 'ignore', 'ignore', 'ignore']);
  });

  it('prefers the more specific name, and new copy over old', () => {
    let m = mapped(rows(['Name', 'Heading'], ['a', 'b']));
    expect(m.cols.map((c) => m.mapping[c.index])).toEqual(['ignore', 'heading']);
    // the old heading is the name the page has now (a rename sheet); an old key line is just ignored
    m = mapped(rows(['Old heading', 'New heading', 'Current key line', 'Updated key line'], ['a', 'b', 'c', 'd']));
    expect(m.cols.map((c) => m.mapping[c.index])).toEqual(['currentName', 'heading', 'ignore', 'subheading']);
  });

  it('a rename sheet: "Current Name" next to "New Name" is the current name, and rows carry it', () => {
    const r = rows(['#', 'Current Name', 'New Name', 'Page URL'], ['1', 'DIFC Category 4 License', 'DIFC Company Setup - Category 4', 'https://arnifi.com/product-details/licence/difc/difc-category-4-license']);
    const m = mapped(r);
    expect(m.cols.map((c) => m.mapping[c.index])).toEqual(['ignore', 'currentName', 'heading', 'url']);
    const plan = buildRows(r, m.header, m.mapping);
    expect(plan.rows[0]).toMatchObject({ heading: 'DIFC Company Setup - Category 4', currentName: 'DIFC Category 4 License' });
  });

  it('a column of web addresses becomes the page URL even without a telling header', () => {
    const { cols, mapping } = mapped(rows(['Heading', 'Where'], ['UAE', 'https://arnifi.com/a'], ['KSA', 'https://arnifi.com/b']));
    expect(mapping[cols[1].index]).toBe('url');
    // …but not a column of image files
    const img = mapped(rows(['Heading', 'Where'], ['UAE', 'https://cdn.x/a.jpg'], ['KSA', 'https://cdn.x/b.png']));
    expect(img.mapping[img.cols[1].index]).toBe('ignore');
  });

  it('assigning a field moves it; highlights may span columns', () => {
    let m = autoMap([{ index: 0, header: 'Heading', samples: [] }, { index: 1, header: 'Title', samples: [] }, { index: 2, header: 'Notes', samples: [] }]);
    expect(m).toEqual(['heading', 'ignore', 'ignore']);
    m = assign(m, 1, 'heading');
    expect(m).toEqual(['ignore', 'heading', 'ignore']);
    m = assign(assign(m, 0, 'highlights'), 2, 'highlights');
    expect(m).toEqual(['highlights', 'heading', 'highlights']);
    expect(assign(m, 1, 'ignore')).toEqual(['highlights', 'ignore', 'highlights']);
  });
});

describe('header row', () => {
  it('finds the header under a title block', () => {
    const r = rows(['Listing copy, Q1 2027'], [], ['Owner: Marketing'], ['Product name', 'Key line', 'Country'], ['UAE Mainland', 'Fast', 'UAE']);
    expect(detectHeaderRow(r)).toBe(3);
  });

  it('without recognisable headers, takes the first row with two or more cells', () => {
    expect(detectHeaderRow(rows(['Listing copy'], ['Colonne 1', 'Colonne 2'], ['a', 'b']))).toBe(1);
    expect(detectHeaderRow(rows([], ['', '']))).toBeNull();
  });

  it('"no header row" keeps the first row as data and labels columns by letter', () => {
    const r = rows(['UAE Mainland Company Setup', 'Fast'], ['DMCC Setup', 'JLT']);
    const cols = columnsOf(r, null);
    expect(cols.map((c) => c.label)).toEqual(['Column A', 'Column B']);
    const plan = buildRows(r, null, ['heading', 'subheading']);
    expect(plan.rows.map((x) => [x.row, x.heading])).toEqual([[1, 'UAE Mainland Company Setup'], [2, 'DMCC Setup']]);
  });
});

describe('rows → card rows', () => {
  const head = ['Heading', 'Key line', 'Country', 'Highlights', 'Page URL', 'Image prompt', 'File name', 'Notes'];
  const plan = (...data: string[][]) => {
    const r = rows(head, ...data);
    return buildRows(r, 0, autoMap(columnsOf(r, 0)));
  };

  it('trims, collapses whitespace and numbers the kept rows; empty rows are counted, not listed', () => {
    const p = plan(['  UAE   Mainland\nCompany Setup ', ' Fast and efficient ', ' UAE '], [], ['', '', '', '', '', '', '', ''], ['DMCC Setup']);
    expect(p.empty).toBe(2);
    expect(p.skipped).toEqual([]);
    expect(p.rows.map((r) => [r.row, r.position, r.heading, r.subheading, r.country])).toEqual([
      [2, 1, 'UAE Mainland Company Setup', 'Fast and efficient', 'UAE'],
      [5, 2, 'DMCC Setup', '', ''],
    ]);
  });

  it('a row without a heading is skipped with its reason', () => {
    const p = plan(['', 'Key line only', 'Oman', '', '', '', '', 'TBC'], ['UAE Golden Visa']);
    expect(p.skipped).toEqual([{ row: 2, reason: 'No heading' }]);
    expect(p.rows.map((r) => r.row)).toEqual([3]);
  });

  it('card text that cannot fit skips the row; long context is cut and noted', () => {
    const long = 'Company setup '.repeat(40);   // 560 characters
    const p = plan([long.trim()], ['Ok', long], ['Fine', 'Fast', 'C'.repeat(150), '', '', 'P'.repeat(2500), 'f'.repeat(130)]);
    expect(p.skipped).toEqual([
      { row: 2, reason: 'Heading is 559 characters; a card takes 300' },
      { row: 3, reason: 'Key line is 559 characters; a card takes 300' },
    ]);
    const [r] = p.rows;
    expect(r.country).toHaveLength(120);
    expect(r.country.endsWith('…')).toBe(true);
    expect(r.imagePrompt).toHaveLength(2000);
    expect(r.slug).toHaveLength(120);
    expect(p.notes.map((n) => n.note)).toEqual(['Country cut to 120 characters', 'Image prompt cut to 2000 characters', 'File name cut to 120 characters']);
    expect(ImportSheetBody.safeParse({ importId: 'abcdefgh12', file: 'x.xlsx', sheet: 'S', rows: p.rows }).success).toBe(true);
  });

  it('highlights: one per line or bullet, bullets and numbering dropped, several columns joined', () => {
    expect(splitHighlights('• 100% foreign ownership\n• Office space options;  Bank account  ')).toEqual(['100% foreign ownership', 'Office space options', 'Bank account']);
    expect(splitHighlights('1. EU access\n2) 12.5% tax\n- Registered office')).toEqual(['EU access', '12.5% tax', 'Registered office']);
    const r = rows(['Heading', 'Highlight 1', 'Highlight 2'], ['Ireland', 'EU access', 'Low tax\nFast']);
    expect(buildRows(r, 0, autoMap(columnsOf(r, 0))).rows[0].highlights).toEqual(['EU access', 'Low tax', 'Fast']);
    const many = plan(['X', '', '', Array.from({ length: 15 }, (_, i) => `H${i}`).join('\n')]);
    expect(many.rows[0].highlights).toHaveLength(12);
    expect(many.notes[0].note).toBe('Only the first 12 of 15 highlights kept');
  });

  it('page URLs: https:// is added when missing; anything else is left out with a note; a cell link wins', () => {
    expect(webUrl('arnifi.com/product-details/ireland')).toBe('https://arnifi.com/product-details/ireland');
    expect(webUrl('www.arnifi.com')).toBe('https://www.arnifi.com');
    expect(webUrl('javascript:alert(1)')).toBeNull();
    expect(webUrl('View page')).toBeNull();
    const p = plan(['A', '', '', '', 'View page'], ['B', '', '', '', 'ftp://x.y/z']);
    expect(p.rows.map((r) => r.url)).toEqual(['', '']);
    expect(p.notes.map((n) => n.row)).toEqual([2, 3]);
    const linked = buildRows([{ row: 1, cells: head }, { row: 2, cells: ['A', '', '', '', 'View page'], links: { 4: 'https://arnifi.com/a' } }], 0, autoMap(columnsOf(rows(head), 0)));
    expect(linked.rows[0].url).toBe('https://arnifi.com/a');
    expect(linked.notes).toEqual([]);
  });

  it('notes repeated headings but keeps them', () => {
    const p = plan(['UAE Golden Visa'], ['uae golden visa']);
    expect(p.rows).toHaveLength(2);
    expect(p.notes).toEqual([{ row: 3, note: 'Same heading as row 2' }]);
  });

  it(`stops at ${MAX_SHEET_ROWS} cards and counts the rest`, () => {
    const r: RawRow[] = [{ row: 1, cells: ['Heading'] }, ...Array.from({ length: MAX_SHEET_ROWS + 3 }, (_, i) => ({ row: i + 2, cells: [`Card ${i}`] }))];
    const t = performance.now();
    const p = buildRows(r, 0, ['heading']);
    expect(performance.now() - t).toBeLessThan(500);
    expect(p.rows).toHaveLength(MAX_SHEET_ROWS);
    expect(p.rows.at(-1)!.position).toBe(MAX_SHEET_ROWS);
    expect(p.overLimit).toBe(3);
  });

  it('names the project after the file', () => {
    expect(nameFromFile('listing-copy_Q1 2027.xlsx')).toBe('listing copy Q1 2027');
  });
});

describe('CSV', () => {
  it('quotes, escaped quotes, line breaks inside cells, CRLF and blank lines', () => {
    const { rows: r } = parseCsv('Heading,Highlights\r\n"UAE, Mainland","a\nb"\r\n\r\n"He said ""hi""",x\r\nThe "best" setup,y');
    expect(r).toEqual([['Heading', 'Highlights'], ['UAE, Mainland', 'a\nb'], [''], ['He said "hi"', 'x'], ['The "best" setup', 'y']]);
  });

  it('semicolon, tab and sep= files; a BOM is dropped; values stay as typed', () => {
    expect(parseCsv('Heading;Price\n001;1/2/2026\n').rows).toEqual([['Heading', 'Price'], ['001', '1/2/2026']]);
    expect(parseCsv('Heading\tCountry\nA\tB').rows).toEqual([['Heading', 'Country'], ['A', 'B']]);
    expect(parseCsv('sep=;\nHeading;Country\nA,1;B').rows).toEqual([['Heading', 'Country'], ['A,1', 'B']]);
    expect(parseCsv('﻿Heading,Country\nA,B').rows[0]).toEqual(['Heading', 'Country']);
  });

  it('reads UTF-8, UTF-16 and Windows-1252 (older Excel) text', () => {
    expect(decodeText(new TextEncoder().encode('﻿Café'))).toBe('Café');
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe('Café');
    const u16 = new Uint8Array([0xff, 0xfe, ...[...'Hé'].flatMap((ch) => [ch.charCodeAt(0), 0])]);
    expect(decodeText(u16)).toBe('Hé');
  });

  it('a very long cell survives whole', async () => {
    const book = await readSheetBytes('x.csv', new TextEncoder().encode(`Heading\n${'x'.repeat(40_000)}\n`));
    expect(book.sheets[0].rows[1].cells[0]).toHaveLength(40_000);
  });
});

describe('Excel cells → text', () => {
  const book = () => {
    const ws = XLSX.utils.aoa_to_sheet([['Heading', 'Price', 'Share', 'Updated', 'Live', 'Code', 'Broken'], ['UAE Mainland', 12500, 0.15, 46329, true, 1, 0]]);
    ws.B2.z = '#,##0';
    ws.C2.z = '0%';
    ws.D2.z = 'd mmm yyyy';
    ws.F2.z = '000';
    ws.G2 = { t: 'e', v: 42, w: '#N/A' };
    ws.H1 = { t: 's', v: 'At' };
    ws.H2 = { t: 'n', v: 46329.6041666667, z: 'm/d/yy h:mm' };
    ws['!ref'] = 'A1:H2';
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Listings');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Read me']]), 'Read me');
    return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  };

  it('numbers as displayed, dates as ISO in any locale, booleans, errors as nothing', () => {
    const b = readWorkbook('copy.xlsx', book(), 100);
    expect(b.sheets.map((s) => s.name)).toEqual(['Listings', 'Read me']);
    expect(b.sheets[0].rows[1].cells).toEqual(['UAE Mainland', '12,500', '15%', '2026-11-03', 'TRUE', '001', '', '2026-11-03 14:30']);
    expect(cellText({ t: 'z' })).toBe('');
    expect(cellText({ t: 'd', v: new Date('2026-12-03T00:00:00Z') })).toBe('2026-12-03');
  });

  it('reads the older .xls format too', async () => {
    const ws = XLSX.utils.aoa_to_sheet([['Product name', 'Country'], ['Bahrain Company Formation', 'Bahrain']]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const xls = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'biff8' }));
    const b = await readSheetBytes('old.xls', xls);
    expect(b.kind).toBe('xls');
    expect(b.sheets[0].rows[1].cells).toEqual(['Bahrain Company Formation', 'Bahrain']);
  });

  it('refuses a file named .xlsx that is not one, and an empty file', async () => {
    await expect(readSheetBytes('fake.xlsx', new TextEncoder().encode('Heading\nA'))).rejects.toThrow(/isn’t an Excel workbook/);
    await expect(readSheetBytes('empty.csv', new Uint8Array())).rejects.toThrow(/empty/);
  });

  it(`reads at most ${MAX_SHEET_ROWS} rows (plus a title block) and says the sheet had more`, () => {
    const ws = XLSX.utils.aoa_to_sheet([['Heading'], ...Array.from({ length: 60 }, (_, i) => [`Card ${i}`])]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'S');
    const t = readWorkbook('big.xlsx', new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })), 20).sheets[0];
    expect(t.rows).toHaveLength(20);
    expect(t.truncated).toBe(true);
    expect(t.totalRows).toBe(61);
  });
});

describe('the sample listing sheet (tests/fixtures)', () => {
  const read = (f: string) => readSheetBytes(f, new Uint8Array(readFileSync(join(FIXTURES, f))));

  it('xlsx: first sheet, headers found, every column mapped or ignored, rows checked', async () => {
    const book = await read('listing-sheet.xlsx');
    expect(book.sheets.map((s) => s.name)).toEqual(['Listings', 'Read me']);
    const table = book.sheets[0];
    const header = detectHeaderRow(table.rows);
    expect(header).toBe(0);
    const cols = columnsOf(table.rows, header);
    const mapping = autoMap(cols);
    expect(Object.fromEntries(cols.map((c) => [c.label, mapping[c.index]]))).toEqual({
      'Product name': 'heading', 'Key line': 'subheading', Country: 'country', Category: 'category', 'Authority / Jurisdiction': 'authority',
      Highlights: 'highlights', 'Page URL': 'url', 'Image prompt': 'imagePrompt', 'File name': 'slug', 'Price (AED)': 'ignore', 'Last updated': 'ignore', Notes: 'ignore',
    });
    expect(cols.find((c) => c.label === 'Price (AED)')!.samples[0]).toBe('12,500');
    expect(cols.find((c) => c.label === 'Last updated')!.samples[0]).toBe('2026-11-03');

    const plan = buildRows(table.rows, header, mapping);
    expect(plan.rows).toHaveLength(18);
    expect(plan.empty).toBe(1);
    expect(plan.skipped).toEqual([{ row: 13, reason: 'No heading' }]);
    expect(plan.notes).toEqual([]);
    const [first] = plan.rows;
    expect(first).toEqual({
      row: 2, position: 1, heading: 'UAE Mainland Company Setup', subheading: 'Trade licence in as little as 5 days', country: 'United Arab Emirates',
      category: 'Business setup', authority: 'Dubai Department of Economy and Tourism (DET)',
      highlights: ['100% foreign ownership', 'Office space options', 'Corporate bank account support'],
      url: 'https://arnifi.com/product-details/uae-mainland-company-setup',
      imagePrompt: 'Dubai business district at golden hour, glass towers reflecting warm light, seen from a quiet office terrace, no people',
      slug: 'uae-mainland-company-setup', currentName: '',
    });
    const byHeading = new Map(plan.rows.map((r) => [r.heading, r]));
    expect(byHeading.get('Ireland Company Setup')!.url).toBe('https://arnifi.com/product-details/ireland-company-setup');
    expect(byHeading.get('UAE VAT Registration')!.url).toBe('https://arnifi.com/product-details/uae-vat-registration');
    expect(byHeading.get('UAE Golden Visa')!.row).toBe(14);
    expect(plan.rows.filter((r) => r.imagePrompt)).toHaveLength(11);
    // what the API takes, in its chunks
    for (let i = 0; i < plan.rows.length; i += SHEET_CHUNK) {
      expect(ImportSheetBody.safeParse({ importId: 'fixture001', file: book.file, sheet: table.name, rows: plan.rows.slice(i, i + SHEET_CHUNK) }).success).toBe(true);
    }
  });

  it('csv: the same cards as the workbook (its "View page" cell has no link to follow)', async () => {
    const [x, c] = [await read('listing-sheet.xlsx'), await read('listing-sheet.csv')];
    const planOf = (b: typeof x) => {
      const t = b.sheets[0];
      const h = detectHeaderRow(t.rows);
      return buildRows(t.rows, h, autoMap(columnsOf(t.rows, h)));
    };
    const [px, pc] = [planOf(x), planOf(c)];
    expect(c.sheets[0].name).toBe('listing-sheet');
    expect(pc.rows.map((r) => ({ ...r, url: r.heading === 'UAE VAT Registration' ? '' : r.url }))).toEqual(px.rows.map((r) => ({ ...r, url: r.heading === 'UAE VAT Registration' ? '' : r.url })));
    expect(pc.notes).toEqual([{ row: 19, note: 'Page URL “View page” isn’t a web address, so it was left out' }]);
    expect(pc.skipped).toEqual(px.skipped);
  });
});

describe('sending rows (upload.ts)', () => {
  const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ImportSheetBody.shape.rows.element.parse({ row: i + 2, position: i + 1, heading: `Card ${i + 1}` }));
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it(`sends ${SHEET_CHUNK} rows per request, flags the last chunk, and retries a server error with the same rows`, async () => {
    const { sendSheetRows } = await import('./upload');
    const sent: { rows: number; first: number; last: boolean }[] = [];
    let failOnce = true;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const b = JSON.parse(String((init as RequestInit).body));
      if (b.rows[0].row === 102 && failOnce) { failOnce = false; return reply(503, { error: 'Something went wrong. Try again.' }); }
      sent.push({ rows: b.rows.length, first: b.rows[0].row, last: b.last });
      return reply(201, { created: b.rows.length, total: null });
    });
    vi.useFakeTimers();
    try {
      const progress: number[] = [];
      const run = sendSheetRows({ projectId: 'prj_1', importId: 'abcdefgh12', file: 'f.xlsx', sheet: 'S', rows: rowsOf(250), done: 0 }, (d) => progress.push(d));
      await vi.runAllTimersAsync();
      expect(await run).toBe(250);
      expect(sent).toEqual([{ rows: 100, first: 2, last: false }, { rows: 100, first: 102, last: false }, { rows: 50, first: 202, last: true }]);
      expect(progress).toEqual([100, 200, 250]);
    } finally {
      vi.useRealTimers();
      fetchMock.mockRestore();
    }
  });

  it('stops on a refusal and says how far it got, so the rest can be sent later', async () => {
    const { sendSheetRows, SheetImportError } = await import('./upload');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const b = JSON.parse(String((init as RequestInit).body));
      return b.rows[0].row === 102 ? reply(400, { error: 'Row 140: the heading is empty.' }) : reply(201, { created: b.rows.length, total: null });
    });
    try {
      const u = { projectId: 'prj_1', importId: 'abcdefgh12', file: 'f.xlsx', sheet: 'S', rows: rowsOf(250), done: 0 };
      const err = await sendSheetRows(u, () => {}).catch((e) => e);
      expect(err).toBeInstanceOf(SheetImportError);
      expect(err.done).toBe(100);
      expect(err.message).toBe('100 of 250 cards were made. Row 140: the heading is empty.');
      expect(fetchMock).toHaveBeenCalledTimes(2);   // a validation error is not retried
      // resuming sends only what is left
      fetchMock.mockImplementation(async (_url, init) => reply(201, { created: JSON.parse(String((init as RequestInit).body)).rows.length, total: 250 }));
      expect(await sendSheetRows({ ...u, done: err.done }, () => {})).toBe(250);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      fetchMock.mockRestore();
    }
  });
});
