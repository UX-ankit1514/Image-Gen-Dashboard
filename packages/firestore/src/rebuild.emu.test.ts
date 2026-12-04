/** "Check again" against the Firestore emulator (skipped unless FIRESTORE_EMULATOR_HOST is set). */
import { describe, expect, it } from 'vitest';
import { SheetRowInput, type Card, type Job } from '@acs/types';
import { RestDb } from './rest';
import { P } from './paths';
import { ctxOf } from './services/context';
import { createProject } from './services/projects';
import { importSheetRows } from './services/sheet';
import { rebuildInfo, recheckRebuild } from './services/rebuild';
import { seedRecipes } from './services/recipes';

const host = process.env.FIRESTORE_EMULATOR_HOST;
const d = host ? describe : describe.skip;

d('checking rows again (emulator)', () => {
  const db = new RestDb({ projectId: `demo-test-recheck-${Date.now()}`, emulatorHost: host });
  const ctx = ctxOf(db);
  const layers = { background: true, gradient: true, logo: true, headline: true, subheading: true };

  it('puts rows that did not rebuild back in the queue, keeping the live image already saved', async () => {
    await seedRecipes(ctx);
    const p = await createProject(ctx, { name: 'Renames', inputType: 'sheet', sheetMode: 'rebuild', recipeId: 'arnifi-light', width: 1600, height: 1000, layers, provider: 'none' });
    const rows = [2, 3, 4].map((row, i) => SheetRowInput.parse({ row, position: i + 1, heading: `Name ${row}`, url: `https://arnifi.com/services/x/s-${row}` }));
    await importSheetRows(ctx, p.id, { importId: 'imp00001', file: 'renames.xlsx', sheet: 'Renamed', rows, last: true });
    const cards = (await db.query<Card>(P.cards(p.id))).sort((a, b) => a.order - b.order);
    expect(cards.map((c) => c.rebuild?.status)).toEqual(['pending', 'pending', 'pending']);
    const firstJobs = (await db.query<Job>(P.jobs, { where: [['projectId', '==', p.id]] })).length;

    // as the job leaves them: one rebuilt, one with no clean photo (its live image kept), one unreadable
    await db.update(P.card(p.id, cards[0].id), { rebuild: rebuildInfo({ status: 'rebuilt', note: 'ok', verifyMean: 0.9 }) });
    await db.update(P.card(p.id, cards[1].id), { rebuild: rebuildInfo({ status: 'no_clean_photo', note: 'no source', liveAssetId: 'ast_live', liveImageUrl: 'https://cdn/x.jpg' }) });
    await db.update(P.card(p.id, cards[2].id), { rebuild: rebuildInfo({ status: 'no_live_image', note: 'unreadable' }) });

    expect(await recheckRebuild(ctx, p.id)).toEqual({ queued: 2 });
    const after = new Map((await db.query<Card>(P.cards(p.id))).map((c) => [c.id, c]));
    expect(after.get(cards[0].id)?.rebuild?.status).toBe('rebuilt');
    expect(after.get(cards[1].id)?.rebuild).toMatchObject({ status: 'pending', liveAssetId: 'ast_live', liveImageUrl: 'https://cdn/x.jpg' });
    expect(after.get(cards[2].id)?.rebuild?.status).toBe('pending');
    const jobs = await db.query<Job>(P.jobs, { where: [['projectId', '==', p.id]] });
    expect(jobs.length).toBe(firstJobs + 1);
    expect(jobs.find((j) => (j.input.cardIds as string[]).includes(cards[1].id) && (j.input.cardIds as string[]).length === 2)).toBeTruthy();

    // a named row is checked again even when it was rebuilt; a pending one is left alone
    expect(await recheckRebuild(ctx, p.id, [cards[0].id, cards[1].id])).toEqual({ queued: 1 });

    // only a project that keeps each page's image can be checked again
    const ai = await createProject(ctx, { name: 'New photos', inputType: 'sheet', sheetMode: 'ai', recipeId: 'arnifi-light', width: 1600, height: 1000, layers, provider: 'none' });
    await expect(recheckRebuild(ctx, ai.id)).rejects.toThrow(/checked again/);
  });
});
