/** Import from sheet, server side: a mapped row → page context + needs-image card + V1, and the API's
 *  validation (services/sheet.ts, packages/types/src/sheet.ts). No database needed. */
import { describe, expect, it } from 'vitest';
import { applyOverrides, buildRecipe } from '@acs/renderer';
import { composeGenerationPrompt, effectiveRequest } from '@acs/providers';
import { ImportSheetBody, SheetRowInput, sheetIssueMessage, type DefaultsRevision, type SheetRow, type TextLayer } from '@acs/types';
import { withToggles } from './services/projects';
import { sheetDocId, sheetRowDocs } from './services/sheet';

const base = withToggles(buildRecipe('arnifi-light', 1600, 1000), { background: true, gradient: true, logo: true, headline: true, subheading: false });
const rev: DefaultsRevision = { id: 'rev_1', projectId: 'prj_1', base, reason: 'Project created', createdAt: '2026-12-03T00:00:00.000Z' };
const row = (r: Partial<SheetRow> = {}): SheetRow => SheetRowInput.parse({ row: 14, position: 13, heading: 'UAE Golden Visa', ...r });
const docs = (r: SheetRow) => sheetRowDocs({
  projectId: 'prj_1', rev, importId: 'imp00001', file: 'Listing copy.xlsx', sheet: 'Listings', row: r,
  ids: { page: 'pg_1', card: 'card_1', version: 'ver_1' }, actor: 'owner', now: '2026-12-03T10:00:00.000Z',
});
const text = (d: ReturnType<typeof applyOverrides>, id: string) => d.layers.find((l) => l.id === id) as TextLayer;

const golden = row({
  subheading: '10-year residency for investors and talent', country: 'United Arab Emirates', category: 'Visa services',
  authority: 'Federal Authority for Identity and Citizenship (ICP)', highlights: ['Family sponsorship', 'No sponsor needed'],
  url: 'https://arnifi.com/product-details/uae-golden-visa', imagePrompt: 'A passport on a marble desk, soft window light', slug: 'uae-golden-visa',
});

describe('row → page context, card and version', () => {
  it('the row becomes the page context the AI prompt reads', () => {
    const { page } = docs(golden);
    expect(page).toMatchObject({
      id: 'pg_1', projectId: 'prj_1', scanId: 'sheet', url: 'https://arnifi.com/product-details/uae-golden-visa', slug: 'uae-golden-visa',
      h1: 'UAE Golden Visa', name: 'UAE Golden Visa', title: 'UAE Golden Visa', subheading: '10-year residency for investors and talent',
      country: 'United Arab Emirates', category: 'Visa services', authority: 'Federal Authority for Identity and Citizenship (ICP)',
      jurisdiction: 'Federal Authority for Identity and Citizenship (ICP)',
      highlights: [{ title: 'Family sponsorship', desc: '' }, { title: 'No sponsor needed', desc: '' }], images: [], status: 'ok',
      rawMetadata: { source: 'sheet', file: 'Listing copy.xlsx', sheet: 'Listings', row: 14, position: 13, importId: 'imp00001' },
    });
  });

  it('a needs-image card that remembers its row, its file name and its own image request', () => {
    const { card } = docs(golden);
    expect(card).toMatchObject({
      id: 'card_1', projectId: 'prj_1', sourcePageId: 'pg_1', name: 'UAE Golden Visa', slug: 'uae-golden-visa', order: 13,
      status: 'needs_image', stage: 'imported', backgroundAssetId: null, currentVersionId: 'ver_1', approvedVersionId: null, versionCount: 1,
      sourceLabel: 'Sheet', sheetRow: { file: 'Listing copy.xlsx', sheet: 'Listings', row: 14, slug: 'uae-golden-visa' },
      imagePrompt: 'A passport on a marble desk, soft window light',
    });
    expect(card.warnings.map((w) => w.code)).toEqual(['missing_image']);
  });

  it("the heading and key line go on the project's layers; the layer switches still decide what shows", () => {
    const { version } = docs(golden);
    expect(version).toMatchObject({ id: 'ver_1', cardId: 'card_1', number: 1, defaultsRev: 'rev_1', width: 1600, height: 1000, reason: 'Imported from sheet row 14' });
    const d = applyOverrides(base, version.overrides);
    expect(text(d, 'headline')).toMatchObject({ text: 'UAE Golden Visa', visible: true, provenance: { kind: 'imported', original: 'UAE Golden Visa', ref: 'sheet row 14' } });
    expect(text(d, 'subheading')).toMatchObject({ text: '10-year residency for investors and talent', visible: false });
    const shown = withToggles(base, { background: true, gradient: true, logo: true, headline: false, subheading: true });
    const d2 = applyOverrides(shown, sheetRowDocs({ ...docsInput(), rev: { ...rev, base: shown } }).version.overrides);
    expect([text(d2, 'headline').visible, text(d2, 'subheading').visible]).toEqual([false, true]);
    // the background layer is untouched: no photo yet
    const bg = (x: typeof d) => x.layers.find((l) => l.type === 'background');
    expect(bg(d)).toEqual(bg(base));
  });

  it('without a key line the card uses what a scanned page would: the first highlight, else the authority', () => {
    const a = applyOverrides(base, docs(row({ highlights: ['Fast and efficient setup.'] })).version.overrides);
    expect(text(a, 'subheading').text).toBe('Fast and efficient setup');
    const b = applyOverrides(base, docs(row({ authority: 'CRO' })).version.overrides);
    expect(text(b, 'subheading').text).toBe('CRO');
  });

  it('a bare row (heading only) still makes a card; optional fields stay empty', () => {
    const { page, card } = docs(row());
    expect([page.url, page.country, page.category, page.authority, page.highlights]).toEqual(['', null, null, null, []]);
    expect([card.imagePrompt, card.sheetRow?.slug, card.slug]).toEqual([null, null, 'uae-golden-visa']);
  });

  it('ids come from the import and the row: the same row sent again is the same document', async () => {
    const a = await sheetDocId('card', 'prj_1:imp00001:14');
    expect(a).toMatch(/^card_[0-9a-f]{16}$/);
    expect(await sheetDocId('card', 'prj_1:imp00001:14')).toBe(a);
    expect(await sheetDocId('card', 'prj_1:imp00001:15')).not.toBe(a);
    expect(await sheetDocId('card', 'prj_1:imp00002:14')).not.toBe(a);
  });
});

function docsInput() {
  return { projectId: 'prj_1', rev, importId: 'imp00001', file: 'f.xlsx', sheet: 'S', row: golden, ids: { page: 'p', card: 'c', version: 'v' }, actor: 'owner', now: '' };
}

describe('the row in the AI prompt', () => {
  const project = { name: 'Listing copy', brief: 'Premium, realistic UAE business photography.', negativeConstraints: [], rules: [], recipeId: 'arnifi-light' };
  const prompt = (request: string, cardRequest: string | null) => composeGenerationPrompt({ project, page: docs(golden).page, request, cardRequest, width: 1600, height: 670 });

  it("the row's context fills PAGE CONTEXT and its image prompt is the request; the brief still applies", () => {
    const p = prompt('', 'A passport on a marble desk, soft window light');
    expect(p).toContain('PROJECT BRIEF\nPremium, realistic UAE business photography.');
    expect(p).toContain('PAGE CONTEXT\nService: UAE Golden Visa\nCategory: Visa services\nCountry: United Arab Emirates\nAuthority / jurisdiction: Federal Authority for Identity and Citizenship (ICP)\nPage: https://arnifi.com/product-details/uae-golden-visa\nHighlights:\n- Family sponsorship\n- No sponsor needed');
    expect(p.endsWith('USER REQUEST\nA passport on a marble desk, soft window light')).toBe(true);
  });

  it('a prompt written for the run is used instead; with neither, the photo fits the brief', () => {
    expect(prompt('Dubai skyline at dusk', 'A passport on a marble desk').endsWith('USER REQUEST\nDubai skyline at dusk')).toBe(true);
    expect(prompt('  ', null).endsWith('USER REQUEST\nA new background for "UAE Golden Visa" that fits the brief.')).toBe(true);
    expect(effectiveRequest({ request: ' ', cardRequest: ' x ' })).toBe('x');
  });
});

describe('API validation (one chunk of rows)', () => {
  const body = (rows: unknown[]) => ({ importId: 'abc12345', file: 'Listing copy.xlsx', sheet: 'Listings', rows });

  it('accepts mapped rows and fills defaults', () => {
    const r = ImportSheetBody.safeParse(body([{ row: 2, position: 1, heading: '  UAE Mainland  ' }]));
    expect(r.success && r.data.rows[0]).toMatchObject({ heading: 'UAE Mainland', subheading: '', highlights: [], url: '', imagePrompt: '' });
  });

  it.each([
    [{ row: 14, position: 1, heading: '   ' }, 'Row 14: the heading is empty.'],
    [{ row: 9, position: 1, heading: 'x'.repeat(301) }, 'Row 9: the heading is longer than 300 characters.'],
    [{ row: 3, position: 1, heading: 'A', subheading: 'k'.repeat(301) }, 'Row 3: the key line is longer than 300 characters.'],
    [{ row: 5, position: 1, heading: 'A', url: 'javascript:alert(1)' }, 'Row 5: the page URL is not a web address.'],
    [{ row: 6, position: 1, heading: 'A', imagePrompt: 'p'.repeat(2001) }, 'Row 6: the image prompt is longer than 2000 characters.'],
    [{ row: 7, position: 1, heading: 'A', highlights: Array(13).fill('h') }, 'Row 7: there are more than 12 highlights.'],
  ])('refuses %j with a sentence that names the row', (r, message) => {
    const raw = body([r]);
    const res = ImportSheetBody.safeParse(raw);
    expect(res.success).toBe(false);
    if (!res.success) expect(sheetIssueMessage(res.error.issues, raw)).toBe(message);
  });

  it('caps a request at 100 rows and refuses a row sent twice', () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ row: i + 2, position: i + 1, heading: `Card ${i}` }));
    const a = ImportSheetBody.safeParse(body(many));
    expect(!a.success && sheetIssueMessage(a.error.issues, body(many))).toBe('Check rows: send at most 100 rows at a time.');
    const twice = body([{ row: 2, position: 1, heading: 'A' }, { row: 2, position: 2, heading: 'B' }]);
    const b = ImportSheetBody.safeParse(twice);
    expect(!b.success && sheetIssueMessage(b.error.issues, twice)).toBe('Row 2: it appears twice.');
    expect(ImportSheetBody.safeParse({ ...body([{ row: 2, position: 1, heading: 'A' }]), importId: '../x' }).success).toBe(false);
  });
});
