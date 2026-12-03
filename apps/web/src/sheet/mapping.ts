/**
 * Sheet → card rows (New Project → Import from sheet), without the file parser: finding the header
 * row, matching column names to card fields, and turning each row into what the API takes, with a
 * reason for every row that is left out. Pure and synchronous: it runs again on every mapping change,
 * and a few thousand rows take a few milliseconds.
 *
 * The sheet hasn't been seen yet, so nothing assumes its columns: headers are matched by meaning
 * ("Product name", "New H1", "Key line (max 40)", "Highlight 2"…), and any mapping can be changed.
 */
import { MAX_SHEET_ROWS, SHEET_FIELDS, SHEET_LIMITS, type SheetField, type SheetRow } from '@acs/types';

/** A worksheet as the readers hand it over: text cells, with the spreadsheet's own row numbers. */
export interface RawRow {
  /** The row number the spreadsheet shows (1-based). */
  row: number;
  cells: string[];
  /** Column index → hyperlink target, for cells that link somewhere ("View page"). */
  links?: Record<number, string>;
}
export interface SheetTable {
  name: string;
  rows: RawRow[];
  /** Rows in the sheet, including any past what was read. */
  totalRows: number;
  /** More rows than an import takes were in the sheet; only the first ones were read. */
  truncated: boolean;
}
export interface SheetBook { file: string; kind: 'xlsx' | 'xls' | 'csv'; sheets: SheetTable[] }

export type Target = SheetField | 'ignore';
/** One target per column. */
export type Mapping = Target[];

export const FIELDS: { id: SheetField; label: string; hint: string }[] = [
  { id: 'heading', label: 'Heading', hint: 'Required: the card’s headline' },
  { id: 'subheading', label: 'Key line', hint: 'The first line above the heading' },
  { id: 'country', label: 'Country', hint: 'Steers the AI photo' },
  { id: 'category', label: 'Category', hint: 'Steers the AI photo' },
  { id: 'authority', label: 'Authority / jurisdiction', hint: 'Steers the AI photo' },
  { id: 'highlights', label: 'Highlights', hint: 'One per line; several columns may be highlights' },
  { id: 'url', label: 'Page URL', hint: 'The arnifi.com page the card is for' },
  { id: 'imagePrompt', label: 'Image prompt', hint: 'This card’s own photo request' },
  { id: 'slug', label: 'File name', hint: 'Exported images are named after it' },
  { id: 'currentName', label: 'Current name', hint: 'The name the page has now; rows that keep it can be skipped' },
];
export const FIELD_LABEL = Object.fromEntries(FIELDS.map((f) => [f.id, f.label])) as Record<SheetField, string>;

// ---------------------------------------------------------------- header names → fields

/** Header names per field, most specific first (earlier entries win a tie). */
const SYNONYMS: Record<SheetField, string[]> = {
  heading: ['heading', 'headline', 'title', 'h1', 'product name', 'product title', 'service name', 'service title', 'listing title', 'listing name',
    'package name', 'card heading', 'card title', 'card headline', 'main heading', 'page heading', 'product', 'service', 'package', 'name'],
  subheading: ['subheading', 'sub heading', 'subhead', 'sub head', 'subheadline', 'sub headline', 'subtitle', 'sub title', 'key line', 'keyline',
    'key point', 'kicker', 'tagline', 'tag line', 'strapline', 'first line', 'one liner', 'eyebrow'],
  country: ['country', 'country name', 'nation', 'market'],
  category: ['category', 'service category', 'product category', 'service type', 'product type', 'listing type', 'vertical', 'segment', 'type'],
  authority: ['authority', 'jurisdiction', 'authority jurisdiction', 'jurisdiction authority', 'free zone', 'freezone', 'regulator',
    'licensing authority', 'licence authority', 'license authority', 'issuing authority', 'zone'],
  highlights: ['highlights', 'highlight', 'key highlights', 'highlights and benefits', 'benefits', 'benefit', 'key features', 'features', 'feature',
    'inclusions', 'whats included', 'what is included', 'bullet points', 'bullets', 'bullet', 'usps', 'usp'],
  url: ['url', 'page url', 'page link', 'link', 'product url', 'product link', 'product page', 'listing url', 'listing link', 'service url',
    'web link', 'website', 'webpage', 'web page', 'href', 'source url', 'landing page', 'arnifi url', 'arnifi link'],
  imagePrompt: ['image prompt', 'photo prompt', 'ai prompt', 'prompt', 'image brief', 'photo brief', 'image description', 'photo description',
    'image idea', 'photo idea', 'visual', 'visual brief', 'visual direction', 'background prompt', 'art direction', 'image direction', 'photo direction'],
  slug: ['file name', 'filename', 'file', 'slug', 'image name', 'image file', 'image file name', 'output name', 'output file', 'export name',
    'asset name', 'card file name'],
  // matched in autoMap instead: an "Old …" / "Current …" column of the heading's kind
  currentName: [],
};

/** Words around a header that say which version of the copy it is: new copy wins over the old. */
const NEWER = new Set(['new', 'updated', 'update', 'final', 'proposed', 'revised', 'suggested', 'approved', 'latest']);
const OLDER = new Set(['old', 'current', 'existing', 'previous', 'live', 'original']);
const FILLER = new Set(['text', 'copy', 'en', 'english', 'optional', 'required']);
/** Headers about something else that happen to end in a field's word ("Meta title", "Image URL"). */
const NOT_CARD = new Set(['meta', 'seo', 'og', 'alt', 'image', 'photo', 'img', 'thumbnail', 'banner', 'logo', 'icon']);

const SYN_TOKENS = Object.fromEntries(Object.entries(SYNONYMS).map(([f, list]) => [f, list.map((s) => s.split(' '))])) as Record<SheetField, string[][]>;

/** "New H1 (max 60 chars)*" → { tokens: ['h1'], bias: +1 } */
export function normalizeHeader(header: string) {
  const plain = header.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  let tokens = plain ? plain.split(' ') : [];
  let bias = 0;
  for (let changed = true; changed && tokens.length > 1;) {
    changed = false;
    const [a] = tokens;
    const z = tokens[tokens.length - 1];
    if (NEWER.has(a)) { tokens = tokens.slice(1); bias = 1; changed = true; } else if (OLDER.has(a)) { tokens = tokens.slice(1); bias = -1; changed = true; } else if (FILLER.has(a)) { tokens = tokens.slice(1); changed = true; }
    if (tokens.length > 1 && (FILLER.has(z) || /^\d+$/.test(z))) { tokens = tokens.slice(0, -1); changed = true; } else if (tokens.length > 1 && NEWER.has(z)) { tokens = tokens.slice(0, -1); bias = 1; changed = true; }
  }
  return { tokens, bias };
}

/** The field a header names, and how sure the match is (higher is surer), or null. */
export function matchHeader(header: string): { field: SheetField; score: number } | null {
  const { tokens, bias } = normalizeHeader(header);
  if (!tokens.length) return null;
  let best: { field: SheetField; score: number } | null = null;
  for (const field of Object.keys(SYN_TOKENS) as SheetField[]) {
    SYN_TOKENS[field].forEach((syn, rank) => {
      const exact = syn.length === tokens.length && syn.every((t, i) => t === tokens[i]);
      const suffix = !exact && syn.length < tokens.length && syn.every((t, i) => t === tokens[tokens.length - syn.length + i])
        && !tokens.slice(0, tokens.length - syn.length).some((t) => NOT_CARD.has(t));
      if (!exact && !suffix) return;
      // exact beats "ends with" (then the list order decides); between two "ends with" matches the longer
      // synonym wins ("card sub heading" is a key line, not a heading); "New …" beats "Old …"
      const score = exact ? 100 + bias * 10 - rank : 50 + bias * 10 + syn.length * 5 - rank * 0.01;
      if (!best || score > best.score) best = { field, score };
    });
  }
  return best;
}

const looksLikeUrl = (s: string) => /^(https?:\/\/|www\.)\S+$/i.test(s) && !/\.(jpe?g|png|webp|gif|avif|svg)(\?|$)/i.test(s);

/** Suggested target per column (indexed by the sheet's column): by header name, best match per field;
 *  then, if no header said so, a column of web addresses becomes the page URL. */
export function autoMap(cols: Pick<Column, 'index' | 'header' | 'samples'>[]): Mapping {
  const out: Mapping = Array.from({ length: cols.reduce((m, c) => Math.max(m, c.index + 1), 0) }, () => 'ignore' as Target);
  const bestFor = new Map<SheetField, { col: number; score: number }>();
  for (const c of cols) {
    const m = matchHeader(c.header);
    if (!m) continue;
    if (m.field === 'highlights') { out[c.index] = 'highlights'; continue; }   // "Highlight 1", "Highlight 2"… all count
    const cur = bestFor.get(m.field);
    if (!cur || m.score > cur.score) bestFor.set(m.field, { col: c.index, score: m.score });
  }
  for (const [field, { col }] of bestFor) out[col] = field;
  // a sheet of renames: the "Current name" / "Old title" column next to the new one is the name the page has now
  const heading = out.indexOf('heading');
  if (heading >= 0 && !out.includes('currentName')) {
    const old = cols.find((c) => c.index !== heading && out[c.index] === 'ignore' && matchHeader(c.header)?.field === 'heading' && normalizeHeader(c.header).bias < 0);
    if (old) out[old.index] = 'currentName';
  }
  if (!out.includes('url')) {
    const urls = cols.find((c) => out[c.index] === 'ignore' && c.samples.length > 0 && c.samples.filter(looksLikeUrl).length / c.samples.length >= 0.8);
    if (urls) out[urls.index] = 'url';
  }
  return out;
}

/** Assigning a single-value field to a column takes it away from the column that had it. */
export function assign(mapping: Mapping, col: number, target: Target): Mapping {
  return mapping.map((t, i) => (i === col ? target : target !== 'ignore' && target !== 'highlights' && t === target ? 'ignore' : t));
}

// ---------------------------------------------------------------- header row and columns

const filled = (r: RawRow) => r.cells.filter((c) => c.trim()).length;

/** Index (into rows) of the header row: the row among the first ten that names the most fields;
 *  without any, the first row with two or more cells; null for an empty sheet. */
export function detectHeaderRow(rows: RawRow[]): number | null {
  const candidates = rows.map((r, i) => ({ r, i })).filter(({ r }) => filled(r) > 0).slice(0, 10);
  if (!candidates.length) return null;
  let best = { i: -1, n: 0 };
  for (const { r, i } of candidates) {
    const n = r.cells.filter((c) => matchHeader(c)).length;
    if (n > best.n) best = { i, n };
  }
  if (best.i >= 0) return best.i;
  return (candidates.find(({ r }) => filled(r) >= 2) ?? candidates[0]).i;
}

export const columnLetter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : columnLetter(Math.floor(i / 26) - 1) + columnLetter(i % 26));

export interface Column { index: number; letter: string; header: string; label: string; samples: string[] }

/** The columns that hold anything, labelled by their header (duplicates numbered, blanks by letter). */
export function columnsOf(rows: RawRow[], headerIndex: number | null): Column[] {
  const head = headerIndex === null ? [] : rows[headerIndex]?.cells ?? [];
  const data = rows.slice(headerIndex === null ? 0 : headerIndex + 1);
  const width = Math.max(head.length, ...data.map((r) => r.cells.length), 0);
  const seen = new Map<string, number>();
  const cols: Column[] = [];
  for (let i = 0; i < width; i++) {
    const header = oneLine(head[i] ?? '');
    const samples: string[] = [];
    for (const r of data) {
      const v = oneLine(r.cells[i] ?? '');
      if (v) samples.push(v);
      if (samples.length >= 20) break;
    }
    if (!header && !samples.length) continue;
    const base = header || `Column ${columnLetter(i)}`;
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    cols.push({ index: i, letter: columnLetter(i), header, label: n > 1 ? `${base} (${n})` : base, samples });
  }
  return cols;
}

// ---------------------------------------------------------------- rows → cards

/** Cell text on one line: every run of whitespace (line breaks, non-breaking spaces) becomes a space. */
export function oneLine(s: string) {
  return s.replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim();
}

/** A highlights cell → items: one per line, or split on • ; | (bullets and numbering dropped). */
export function splitHighlights(s: string) {
  return s.split(/\r?\n|[•·▪●;|]/).map((x) => oneLine(x.replace(/^\s*(?:[-*–—]|\d+[.)])\s+/, ''))).filter(Boolean);
}

/** A page address as typed in a sheet ("arnifi.com/…" gets https://), or null when it isn't one. */
export function webUrl(s: string): string | null {
  let u = oneLine(s);
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u) && /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]|$)/i.test(u)) u = `https://${u}`;
  try {
    const p = new URL(u).protocol;
    return (p === 'http:' || p === 'https:') && u.length <= SHEET_LIMITS.url ? u : null;
  } catch {
    return null;
  }
}

export interface Skip { row: number; reason: string }
export interface Note { row: number; note: string }
export interface RowsPlan {
  rows: SheetRow[];
  skipped: Skip[];
  notes: Note[];
  /** Rows with nothing in them (left out without a mention each). */
  empty: number;
  /** Rows past MAX_SHEET_ROWS (left out; the sheet should be split). */
  overLimit: number;
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** Every data row → a card row, or a reason it can't be one. Trims, skips empty rows, numbers kept rows. */
export function buildRows(rows: RawRow[], headerIndex: number | null, mapping: Mapping): RowsPlan {
  const at = Object.fromEntries(SHEET_FIELDS.map((f) => [f, mapping.indexOf(f)])) as Record<SheetField, number>;
  const hl = mapping.map((t, i) => (t === 'highlights' ? i : -1)).filter((i) => i >= 0);
  const plan: RowsPlan = { rows: [], skipped: [], notes: [], empty: 0, overLimit: 0 };
  const firstWith = new Map<string, number>();
  const text = (r: RawRow, f: SheetField) => (at[f] >= 0 ? oneLine(r.cells[at[f]] ?? '') : '');
  // context only steers the AI photo, so it is cut to fit (and said so) rather than costing the row
  const fitted = (r: RawRow, f: SheetField, max: number) => {
    const v = text(r, f);
    if (v.length <= max) return v;
    plan.notes.push({ row: r.row, note: `${FIELD_LABEL[f]} cut to ${max} characters` });
    return f === 'slug' ? v.slice(0, max).trim() : cut(v, max);
  };

  for (const r of rows.slice(headerIndex === null ? 0 : headerIndex + 1)) {
    if (!r.cells.some((c) => oneLine(c))) { plan.empty++; continue; }
    const heading = text(r, 'heading');
    if (!heading) { plan.skipped.push({ row: r.row, reason: 'No heading' }); continue; }
    if (heading.length > SHEET_LIMITS.heading) { plan.skipped.push({ row: r.row, reason: `Heading is ${heading.length} characters; a card takes ${SHEET_LIMITS.heading}` }); continue; }
    const subheading = text(r, 'subheading');
    if (subheading.length > SHEET_LIMITS.subheading) { plan.skipped.push({ row: r.row, reason: `Key line is ${subheading.length} characters; a card takes ${SHEET_LIMITS.subheading}` }); continue; }
    if (plan.rows.length >= MAX_SHEET_ROWS) { plan.overLimit++; continue; }

    let highlights = hl.flatMap((i) => splitHighlights(r.cells[i] ?? ''));
    if (highlights.length > SHEET_LIMITS.highlights) {
      plan.notes.push({ row: r.row, note: `Only the first ${SHEET_LIMITS.highlights} of ${highlights.length} highlights kept` });
      highlights = highlights.slice(0, SHEET_LIMITS.highlights);
    }
    if (highlights.some((h) => h.length > SHEET_LIMITS.highlight)) plan.notes.push({ row: r.row, note: `Highlights cut to ${SHEET_LIMITS.highlight} characters` });
    highlights = highlights.map((h) => cut(h, SHEET_LIMITS.highlight));

    let url = '';
    if (at.url >= 0) {
      const raw = r.links?.[at.url] ?? r.cells[at.url] ?? '';
      const u = webUrl(raw);
      if (u === null) plan.notes.push({ row: r.row, note: `Page URL “${cut(oneLine(raw), 60)}” isn’t a web address, so it was left out` });
      url = u ?? '';
    }

    const dup = firstWith.get(heading.toLowerCase());
    if (dup) plan.notes.push({ row: r.row, note: `Same heading as row ${dup}` });
    else firstWith.set(heading.toLowerCase(), r.row);

    plan.rows.push({
      row: r.row, position: plan.rows.length + 1, heading, subheading,
      country: fitted(r, 'country', SHEET_LIMITS.country), category: fitted(r, 'category', SHEET_LIMITS.category),
      authority: fitted(r, 'authority', SHEET_LIMITS.authority), highlights, url,
      imagePrompt: fitted(r, 'imagePrompt', SHEET_LIMITS.imagePrompt), slug: fitted(r, 'slug', SHEET_LIMITS.slug),
      currentName: fitted(r, 'currentName', SHEET_LIMITS.currentName),
    });
  }
  return plan;
}

/** The sheet's file name without its extension, as a project name ("listing-copy_v2.xlsx" → "listing copy v2"). */
export function nameFromFile(file: string) {
  return oneLine(file.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ')) || 'Imported sheet';
}
