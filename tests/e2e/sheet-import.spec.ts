/**
 * Import from sheet, end to end through the UI (needs `npm run dev`; no network or AI needed):
 * the sample listing sheet → column mapping → one card per row with the row's words → the Generate
 * screen lists them, with each row's image prompt as its request → an export named after the sheet's
 * file name column, with INDEX.csv pointing back at the rows. The projects it makes are archived after.
 */
import { expect, test, type APIRequestContext } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from '../../apps/web/src/sheet/csv';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'test-results', 'sheet-import');
const H = { 'x-acs': '1' };

interface CardDto { id: string; name: string; order: number; status: string; imagePrompt: string | null; sheetRow: { row: number; slug: string | null; file: string; sheet: string } | null }

async function get<T>(request: APIRequestContext, path: string): Promise<T> {
  const r = await request.get(`/api${path}`);
  expect(r.ok(), `${path} ${r.status()}`).toBeTruthy();
  return r.json() as Promise<T>;
}
async function post<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const r = await request.post(`/api${path}`, { headers: H, data });
  expect(r.ok(), `${path} ${r.status()} ${await r.text()}`).toBeTruthy();
  return r.json() as Promise<T>;
}

const made: string[] = [];
test.afterAll(async ({ request }) => {
  for (const pid of made) await request.patch(`/api/projects/${pid}`, { headers: H, data: { status: 'archived' } });
});

test('xlsx → mapping → 18 cards with their rows → Generate lists them → export named by row', async ({ page, request }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByRole('button', { name: /Import from sheet/ }).click();
  await page.getByTestId('sheet-file').setInputFiles(join(FIXTURES, 'listing-sheet.xlsx'));
  // this test is about new AI photos per row (a sheet with page links may default to keeping each page's image)
  await page.getByTestId('sheet-mode-ai').click();

  // the mapping step: headers matched by name, the rest ignored, skipped rows explained
  await expect(page.getByTestId('sheet-columns')).toBeVisible();
  const becomes = (col: string) => page.getByRole('combobox', { name: `${col} becomes` });
  for (const [col, field] of [['Product name', 'Heading'], ['Key line', 'Key line'], ['Authority / Jurisdiction', 'Authority / jurisdiction'], ['Highlights', 'Highlights'],
    ['Page URL', 'Page URL'], ['Image prompt', 'Image prompt'], ['File name', 'File name'], ['Price (AED)', 'Ignore'], ['Notes', 'Ignore']] as const) {
    await expect(becomes(col)).toHaveText(field);
  }
  await expect(page.getByRole('combobox', { name: 'Sheet' })).toHaveText('Listings');
  await expect(page.getByTestId('sheet-summary')).toContainText('18 rows become cards');
  await page.getByRole('button', { name: /1 skipped/ }).click();
  await expect(page.getByTestId('sheet-issues')).toContainText('Row 13');
  await expect(page.getByTestId('sheet-issues')).toContainText('No heading');
  await expect(page.getByTestId('sheet-preview')).toContainText('UAE Mainland Company Setup');
  await expect(page.getByPlaceholder('Ireland Company Setup')).toHaveValue('listing sheet');
  await page.screenshot({ path: join(OUT, 'mapping.png'), fullPage: true });

  // a mapping can be changed: without a heading column nothing can be created
  await becomes('Product name').click();
  await page.getByRole('option', { name: 'Ignore' }).click();
  await expect(page.getByText('Choose the column that holds each card’s heading.')).toBeVisible();
  await expect(page.getByTestId('create-project')).toBeDisabled();
  await becomes('Product name').click();
  await page.getByRole('option', { name: 'Heading' }).click();

  // the key line follows the First line switch; the hint turns it on
  await page.getByRole('button', { name: 'Show the first line' }).click();
  await expect(page.getByRole('switch', { name: 'First line', exact: true })).toHaveAttribute('data-state', 'checked');
  await page.getByRole('button', { name: /Visa services/ }).click();
  const name = `Sheet e2e ${Date.now().toString(36)}`;
  await page.getByPlaceholder('Ireland Company Setup').fill(name);
  await page.getByTestId('create-project').click();

  // one card per kept row, in sheet order, needing an image, with the row's words
  await page.waitForURL(/\/p\/[^/]+$/, { timeout: 60_000 });
  const pid = page.url().split('/p/')[1];
  made.push(pid);
  const cards = await get<CardDto[]>(request, `/projects/${pid}/cards`);
  expect(cards).toHaveLength(18);
  expect(cards.map((c) => c.sheetRow?.row)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 19, 20, 21]);
  expect(new Set(cards.map((c) => c.status))).toEqual(new Set(['needs_image']));
  expect(cards[0]).toMatchObject({ name: 'UAE Mainland Company Setup', sheetRow: { file: 'listing-sheet.xlsx', sheet: 'Listings', slug: 'uae-mainland-company-setup' } });
  await expect(page.getByText('UAE Golden Visa')).toBeVisible();
  await expect(page.getByText('Row 14')).toBeVisible();

  // the card itself: heading and key line on the canvas, the row in the inspector
  await page.goto(`/p/${pid}/c/${cards[0].id}`);
  await expect(page.getByTestId('card-name')).toHaveText('UAE Mainland Company Setup');
  await expect(page.locator('[data-card-root] [data-layer-id="headline"]').first()).toContainText('UAE Mainland Company Setup');
  await expect(page.locator('[data-card-root] [data-layer-id="subheading"]').first()).toContainText('Trade licence in as little as 5 days');
  await expect(page.getByText('of listing-sheet.xlsx')).toBeVisible();
  await expect(page.getByText(/Image prompt:/)).toBeVisible();
  await page.screenshot({ path: join(OUT, 'editor.png') });

  // Generate lists every card; the brief mode says which cards bring their own prompt
  await page.goto(`/p/${pid}/generate`);
  for (const c of cards) await expect(page.getByTestId(`gen-card-${c.id}`)).toBeVisible();
  await page.getByTestId('gen-select-all').click();
  await expect(page.getByTestId('gen-own-prompts')).toHaveText('11 of the chosen cards have an image prompt from the sheet; each is that card’s request.');
  await page.screenshot({ path: join(OUT, 'generate.png'), fullPage: true });

  // …and the request each card's job would carry (the same composer /ai/generate uses)
  const prompt = async (cardId: string, text = '') => (await post<{ prompt: string }>(request, '/ai/compose', { projectId: pid, cardId, prompt: text, mode: 'generate' })).prompt;
  const golden = cards.find((c) => c.name === 'UAE Golden Visa')!;
  const p1 = await prompt(golden.id);
  expect(p1).toContain('PAGE CONTEXT\nService: UAE Golden Visa\nCategory: Visa services\nCountry: United Arab Emirates');
  expect(p1).toContain('PROJECT BRIEF\n');
  expect(p1.endsWith(`USER REQUEST\n${golden.imagePrompt}`)).toBe(true);
  expect((await prompt(golden.id, 'Dubai skyline at dusk')).endsWith('USER REQUEST\nDubai skyline at dusk')).toBe(true);
  const plain = cards.find((c) => !c.imagePrompt)!;
  expect((await prompt(plain.id)).endsWith(`USER REQUEST\nA new background for "${plain.name}" that fits the brief.`)).toBe(true);

  // export two cards: files named after the sheet's File name column, INDEX.csv maps them to rows
  const pick = [cards[0], golden];
  const rec = await post<{ id: string }>(request, `/projects/${pid}/exports`, { scope: 'selected', cardIds: pick.map((c) => c.id), format: 'jpg', scale: 1 });
  let done: { status: string; zipUrl: string | null; fileUrls: { name: string }[]; error: string | null } | null = null;
  await expect.poll(async () => (done = await get(request, `/exports/${rec.id}`)).status, { timeout: 180_000, intervals: [1500] }).toMatch(/completed|failed/);
  expect(done!.error).toBeNull();
  expect(done!.fileUrls.map((f) => f.name)).toEqual(['uae-mainland-company-setup.jpg', 'uae-golden-visa.jpg']);
  const zip = await request.get(done!.zipUrl!);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'export.zip'), await zip.body());
  const [cols, ...rows] = parseCsv(execFileSync('unzip', ['-p', join(OUT, 'export.zip'), 'INDEX.csv'], { encoding: 'utf8' }).trim()).rows;
  expect(cols.slice(-4)).toEqual(['sheet_row', 'sheet_file_name', 'sheet', 'sheet_source']);
  expect(rows.map((r) => [r[0], r[cols.indexOf('sheet_row')], r[cols.indexOf('sheet_file_name')]])).toEqual([
    ['uae-mainland-company-setup.jpg', '2', 'uae-mainland-company-setup'],
    ['uae-golden-visa.jpg', '14', 'uae-golden-visa'],
  ]);
  expect(rows[1][cols.indexOf('sheet_source')]).toBe('listing-sheet.xlsx');
  expect(rows[1][cols.indexOf('headline')]).toBe('UAE Golden Visa');
});

test('only some rows: try a few cards first, by the sheet’s own row numbers', async ({ page, request }) => {
  await page.goto('/new');
  await page.getByRole('button', { name: /Import from sheet/ }).click();
  await page.getByTestId('sheet-file').setInputFiles(join(FIXTURES, 'listing-sheet.xlsx'));
  await page.getByTestId('sheet-mode-ai').click();
  await expect(page.getByTestId('sheet-summary')).toContainText('18 rows become cards');
  await expect(page.getByTestId('create-project')).toHaveText('Create project with 18 cards');

  // "Only some rows" starts at the first five cards: rows 2 to 6
  await page.getByTestId('sheet-rows').getByRole('radio', { name: 'Only some rows' }).click();
  await expect(page.getByTestId('sheet-row-from')).toHaveValue('2');
  await expect(page.getByTestId('sheet-row-to')).toHaveValue('6');
  await expect(page.getByTestId('sheet-summary')).toContainText('5 of 18 rows become cards');
  await expect(page.getByTestId('sheet-preview')).toContainText('All 5 cards');
  await expect(page.getByTestId('create-project')).toHaveText('Create project with 5 cards');

  // a range across a skipped row: only rows with a heading, and the skip is still explained
  await page.getByTestId('sheet-row-from').fill('10');
  await page.getByTestId('sheet-row-to').fill('15');
  await expect(page.getByTestId('sheet-summary')).toContainText('4 of 18 rows become cards');
  await page.getByRole('button', { name: /1 skipped/ }).click();
  await expect(page.getByTestId('sheet-issues')).toContainText('Row 13');
  await page.screenshot({ path: join(OUT, 'some-rows.png'), fullPage: true });

  // no heading in the range: nothing to create
  await page.getByTestId('sheet-row-from').fill('300');
  await page.getByTestId('sheet-row-to').fill('400');
  await expect(page.getByText('No row in that range has a heading.')).toBeVisible();
  await expect(page.getByTestId('create-project')).toBeDisabled();

  await page.getByTestId('sheet-row-from').fill('10');
  await page.getByTestId('sheet-row-to').fill('15');
  await page.getByPlaceholder('Ireland Company Setup').fill(`Sheet e2e some ${Date.now().toString(36)}`);
  await page.getByTestId('create-project').click();
  await page.waitForURL(/\/p\/[^/]+$/, { timeout: 60_000 });
  const pid = page.url().split('/p/')[1];
  made.push(pid);
  const cards = await get<CardDto[]>(request, `/projects/${pid}/cards`);
  expect(cards.map((c) => c.sheetRow?.row)).toEqual([10, 11, 14, 15]);

  // back to all rows
  await page.goto('/new');
  await page.getByRole('button', { name: /Import from sheet/ }).click();
  await page.getByTestId('sheet-file').setInputFiles(join(FIXTURES, 'listing-sheet.xlsx'));
  await page.getByTestId('sheet-rows').getByRole('radio', { name: 'Only some rows' }).click();
  await page.getByTestId('sheet-rows').getByRole('radio', { name: 'All 18' }).click();
  await expect(page.getByTestId('create-project')).toHaveText('Create project with 18 cards');
});

test('csv: the same rows; a header-less sheet maps by letter', async ({ page, request }) => {
  await page.goto('/new');
  await page.getByRole('button', { name: /Import from sheet/ }).click();
  await page.getByTestId('sheet-file').setInputFiles(join(FIXTURES, 'listing-sheet.csv'));
  await expect(page.getByTestId('sheet-summary')).toContainText('18 rows become cards');
  await expect(page.getByRole('button', { name: '1 note' })).toBeVisible();   // "View page" has no link in a CSV

  // a sheet without headers: the first row is data and columns are picked by hand
  await page.getByRole('button', { name: 'Choose another file' }).click();
  await page.getByTestId('sheet-file').setInputFiles({ name: 'bare.csv', mimeType: 'text/csv', buffer: Buffer.from('Bahrain Company Formation;Bahrain\nQatar Financial Centre Setup;Qatar\n') });
  await page.getByRole('combobox', { name: 'Header row' }).click();
  await page.getByRole('option', { name: 'No header row' }).click();
  await page.getByRole('combobox', { name: 'Column A becomes' }).click();
  await page.getByRole('option', { name: 'Heading' }).click();
  await page.getByRole('combobox', { name: 'Column B becomes' }).click();
  await page.getByRole('option', { name: 'Country' }).click();
  await expect(page.getByTestId('sheet-summary')).toContainText('2 rows become cards');
  await page.getByPlaceholder('Ireland Company Setup').fill(`Sheet e2e bare ${Date.now().toString(36)}`);
  await page.getByTestId('create-project').click();
  await page.waitForURL(/\/p\/[^/]+$/, { timeout: 60_000 });
  const pid = page.url().split('/p/')[1];
  made.push(pid);
  const cards = await get<CardDto[]>(request, `/projects/${pid}/cards`);
  expect(cards.map((c) => [c.name, c.sheetRow?.row])).toEqual([['Bahrain Company Formation', 1], ['Qatar Financial Centre Setup', 2]]);
});
