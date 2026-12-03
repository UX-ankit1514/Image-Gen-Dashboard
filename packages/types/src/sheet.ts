/**
 * "Import from sheet" (New Project): every kept row of an Excel or CSV file becomes one card. The
 * browser reads the file and maps its columns (apps/web/src/sheet); the API receives rows already
 * mapped to these fields, a chunk at a time, so a 400-row sheet is a few small atomic writes rather
 * than one long request that could time out halfway.
 */
import { z } from 'zod';

/** What a sheet column can become. Only the heading is required. */
export const SHEET_FIELDS = ['heading', 'subheading', 'country', 'category', 'authority', 'highlights', 'url', 'imagePrompt', 'slug', 'currentName'] as const;
export type SheetField = (typeof SHEET_FIELDS)[number];

/** The most rows one import takes, and the rows sent per request (one atomic write each). */
export const MAX_SHEET_ROWS = 5000;
export const SHEET_CHUNK = 100;

/**
 * Character limits. Card text (heading, key line) must fit, or the row is skipped and reported:
 * cutting someone's copy silently would ship the wrong words. Context only steers the AI prompt, so
 * it is cut to fit instead.
 */
export const SHEET_LIMITS = {
  heading: 300, subheading: 300, country: 120, category: 120, authority: 200,
  highlight: 300, highlights: 12, url: 2048, imagePrompt: 2000, slug: 120, currentName: 300,
} as const;

const optionalText = (max: number, what: string) => z.string().trim().max(max, `the ${what} is longer than ${max} characters`).default('');

const webAddress = (u: string) => {
  if (!u) return true;
  try {
    const p = new URL(u).protocol;
    return p === 'http:' || p === 'https:';
  } catch {
    return false;
  }
};

/** One row, mapped. `row` is the spreadsheet's own row number; `position` its order among kept rows. */
export const SheetRowInput = z.object({
  row: z.number().int().min(1).max(1_048_576),
  position: z.number().int().min(1).max(MAX_SHEET_ROWS),
  heading: z.string().trim().min(1, 'the heading is empty').max(SHEET_LIMITS.heading, `the heading is longer than ${SHEET_LIMITS.heading} characters`),
  subheading: optionalText(SHEET_LIMITS.subheading, 'key line'),
  country: optionalText(SHEET_LIMITS.country, 'country'),
  category: optionalText(SHEET_LIMITS.category, 'category'),
  authority: optionalText(SHEET_LIMITS.authority, 'authority'),
  highlights: z.array(z.string().trim().min(1).max(SHEET_LIMITS.highlight, `a highlight is longer than ${SHEET_LIMITS.highlight} characters`))
    .max(SHEET_LIMITS.highlights, `there are more than ${SHEET_LIMITS.highlights} highlights`).default([]),
  // only web addresses: the editor shows this as a link
  url: optionalText(SHEET_LIMITS.url, 'page URL').refine(webAddress, 'the page URL is not a web address'),
  imagePrompt: optionalText(SHEET_LIMITS.imagePrompt, 'image prompt'),
  slug: optionalText(SHEET_LIMITS.slug, 'file name'),
  /** The name the page has now (a sheet of renames): rows that keep it can be left out. */
  currentName: optionalText(SHEET_LIMITS.currentName, 'current name'),
});
export type SheetRow = z.infer<typeof SheetRowInput>;

export const ImportSheetBody = z.object({
  /** Made by the browser once per import: the same rows sent again (a retry) land on the same cards. */
  importId: z.string().regex(/^[a-z0-9]{8,40}$/, 'the import id is not valid'),
  file: z.string().trim().min(1).max(200),
  sheet: z.string().trim().max(120).default(''),
  rows: z.array(SheetRowInput).min(1, 'there are no rows').max(SHEET_CHUNK, `send at most ${SHEET_CHUNK} rows at a time`),
  /** The import's final chunk: the project's counts are worked out once, here, not after every chunk. */
  last: z.boolean().default(false),
}).superRefine((b, ctx) => {
  const seen = new Set<number>();
  b.rows.forEach((r, i) => {
    if (seen.has(r.row)) ctx.addIssue({ code: 'custom', path: ['rows', i, 'row'], message: 'it appears twice' });
    seen.add(r.row);
  });
});
export type ImportSheetBody = z.infer<typeof ImportSheetBody>;

/** A validation failure as a sentence that names the sheet row ("Row 14: the heading is empty."). */
export function sheetIssueMessage(issues: readonly { path: PropertyKey[]; message: string }[], raw: unknown): string {
  const first = issues[0];
  if (!first) return 'The rows could not be read. Try again.';
  const [top, index] = first.path;
  if (top === 'rows' && typeof index === 'number') {
    const n = (raw as { rows?: { row?: unknown }[] } | null)?.rows?.[index]?.row;
    return `${typeof n === 'number' ? `Row ${n}` : `Row ${index + 1} of this batch`}: ${first.message}.`;
  }
  return `Check ${first.path.map(String).join('.') || 'the rows'}: ${first.message}.`;
}
