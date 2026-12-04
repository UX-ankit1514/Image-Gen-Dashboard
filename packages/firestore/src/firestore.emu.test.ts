/**
 * Domain flows against the Firestore emulator (skipped unless FIRESTORE_EMULATOR_HOST is set):
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run packages/firestore
 */
import { describe, expect, it } from 'vitest';
import { NO_CAPABILITIES, SheetRowInput, type Asset, type Card, type Job, type SourcePage, type TextLayer } from '@acs/types';
import { RestDb } from './rest';
import { inc } from './db';
import { P } from './paths';
import { ctxOf } from './services/context';
import { createProject, getProject, updateProject } from './services/projects';
import { createGenerateJobs } from './services/ai';
import { approveCard, commitVersion, createCardsFromPages, getCardBundle, listCards, rejectCard, restoreVersion, saveDraft } from './services/cards';
import { importSheetRows } from './services/sheet';
import { runBatch } from './services/batch';
import { createExport } from './services/sources';
import { applyOverrides, diffOverrides, updateLayer } from '@acs/renderer';
import { seedRecipes } from './services/recipes';
import { activeJobs, appendToBatch, cancelBatch, claimCompanionJob, completeJob, enqueueBatch } from './services/jobs';

const host = process.env.FIRESTORE_EMULATOR_HOST;
const d = host ? describe : describe.skip;

d('firestore domain flows (emulator)', () => {
  const db = new RestDb({ projectId: `demo-test-${Date.now()}`, emulatorHost: host });
  const ctx = ctxOf(db);

  it('REST round-trip keeps types, increments and nested maps', async () => {
    await db.set('t/a', { n: 1, f: 1.5, s: 'x', b: true, nul: null, arr: [1, 'a', { z: 2 }], m: { deep: { x: [1, 2] } } });
    await db.update('t/a', { n: inc(2), s: 'y' });
    expect(await db.get('t/a')).toEqual({ n: 3, f: 1.5, s: 'y', b: true, nul: null, arr: [1, 'a', { z: 2 }], m: { deep: { x: [1, 2] } } });
    const rows = await db.query<{ n: number }>('t', { where: [['n', '>=', 3]] });
    expect(rows).toHaveLength(1);
  });

  it('transactions read, write and serialise (companion job claims)', async () => {
    await db.set('t/tx', { n: 1 });
    const results = await Promise.all([1, 2, 3].map(() => db.transaction(async (tx) => {
      const d = await tx.get<{ n: number }>('t/tx');
      tx.update('t/tx', { n: d!.n + 1 });
      return d!.n;
    })));
    expect((await db.get<{ n: number }>('t/tx'))!.n).toBe(4);
    expect(new Set(results).size).toBe(3);
  }, 30_000);

  it('project → cards → edit → versions → approve → reject → export safety', async () => {
    await seedRecipes(ctx);
    const project = await createProject(ctx, {
      name: 'Ireland Company Setup', inputType: 'url', recipeId: 'arnifi-light', width: 1600, height: 1000,
      layers: { background: true, gradient: true, logo: true, headline: true, subheading: true }, provider: 'none',
    });
    // two scanned pages, one image each (the same photo, to exercise the repeat framing)
    const asset: Asset = { id: 'ast_test1', workspaceId: 'arnifi', projectId: project.id, type: 'image', source: 'website', role: 'banner', sourcePageId: null,
      sourceUrl: 'https://x/a.png', name: 'a.png', storageKey: 'k', thumbKey: null, previewKey: null, width: 1600, height: 1000, mimeType: 'image/png',
      bytes: 1, sha256: null, dhash: null, inkScore: null, flags: { lowRes: false }, analysis: null, status: 'ready', error: null, createdAt: new Date().toISOString() };
    await db.set(P.asset(asset.id), asset);
    const page = (id: string, h1: string): SourcePage => ({ id, projectId: project.id, scanId: 's', url: `https://arnifi.com/${id}`, slug: id, pageType: 'detail',
      title: h1, name: h1, h1, subheading: '', highlights: [{ title: 'Fast and Efficient Setup.', desc: '' }], benefits: [], country: 'Ireland', jurisdiction: null,
      authority: 'CRO', category: null, price: null, estTime: null, images: [{ url: 'https://x/a.png', role: 'banner', assetId: asset.id }], relatedLinks: [],
      rawMetadata: {}, status: 'ok', error: null, contentHash: 'h', lastScannedAt: new Date().toISOString() });
    await db.set(P.page(project.id, 'p1'), page('p1', 'Basic Registration'));
    await db.set(P.page(project.id, 'p2'), page('p2', 'Premium Registration'));

    const cards = await createCardsFromPages(ctx, project.id, ['p1', 'p2']);
    expect(cards).toHaveLength(2);
    const b1 = await getCardBundle(ctx, project.id, cards[0].id);
    const b2 = await getCardBundle(ctx, project.id, cards[1].id);
    expect((b1.design.layers.find((l) => l.id === 'subheading') as TextLayer).text).toBe('Fast and Efficient Setup');
    const bg1 = b1.design.layers.find((l) => l.id === 'background')!;
    const bg2 = b2.design.layers.find((l) => l.id === 'background')!;
    expect([bg1.type === 'background' && bg1.focalX, bg2.type === 'background' && bg2.focalX]).toEqual([0.5, 0.32]);
    const jobs = await db.query<Job>(P.jobs, { where: [['projectId', '==', project.id]] });
    expect(jobs.filter((j) => j.type === 'render')).toHaveLength(2);

    // edit → autosave draft → commit: a new version with a derived reason
    const edited = updateLayer(b1.design, 'gradient', { opacity: 0.7 });
    await saveDraft(ctx, project.id, cards[0].id, diffOverrides(b1.base, edited), b1.baseRev);
    const c1 = await commitVersion(ctx, project.id, cards[0].id);
    expect(c1.version.number).toBe(2);
    expect(c1.version.reason).toBe('Gradient changed');

    // approve V2, then edit again: the approved pointer stays on V2
    await approveCard(ctx, project.id, cards[0].id);
    const v3 = await commitVersion(ctx, project.id, cards[0].id, { overrides: diffOverrides(b1.base, updateLayer(edited, 'logo', { visible: false })), reason: 'Logo hidden' });
    const after = await db.get<Card>(P.card(project.id, cards[0].id));
    expect(after!.approvedVersionId).toBe(c1.version.id);
    expect(after!.currentVersionId).toBe(v3.version.id);
    expect(after!.status).toBe('needs_review');

    // restore keeps history: V4 = V2's design
    const r = await restoreVersion(ctx, project.id, cards[0].id, c1.version.id);
    expect(r.version.number).toBe(4);
    expect(r.version.overrides).toEqual(c1.version.overrides);

    // reject the other card: structured feedback, status from the tags
    const rej = await rejectCard(ctx, project.id, cards[1].id, ['Wrong subject', 'Looks AI-generated']);
    expect(rej.status).toBe('needs_image');

    // export is what you see: each card's current version (the restored V4 here, not the approved V2), no approval needed
    const ex = await createExport(ctx, project.id, { scope: 'selected', cardIds: [cards[0].id], format: 'png', scale: 1 });
    expect(ex.files).toEqual([{ cardId: cards[0].id, versionId: r.version.id, name: '', key: '', approved: false }]);
    const everything = await createExport(ctx, project.id, { scope: 'all', format: 'jpg', scale: 1 });
    expect(everything.files.map((f) => f.cardId)).toContain(cards[0].id);

    // batch: hide the logo on both; approval no longer protects a card
    await approveCard(ctx, project.id, cards[0].id);
    const res = await runBatch(ctx, project.id, { cardIds: cards.map((c) => c.id), scope: 'selected', op: { action: 'toggle_layer', layerId: 'logo', visible: false } });
    expect(res).toMatchObject({ changed: 2, skippedApproved: 0 });

    // project default: gradient opacity for everyone; card overrides survive
    await runBatch(ctx, project.id, { cardIds: [], scope: 'project_default', includeApproved: true, op: { action: 'patch', reason: 'Darker gradient', overrides: { layers: { gradient: { opacity: 0.9 } } } } });
    const p2 = await getProject(ctx, project.id);
    expect(p2.defaultsRev).not.toBe(project.defaultsRev);
    const nb = await getCardBundle(ctx, project.id, cards[1].id);
    expect(nb.design.layers.find((l) => l.id === 'gradient')!.opacity).toBe(0.9);
    expect(nb.design.layers.find((l) => l.id === 'logo')!.visible).toBe(false);
    expect(applyOverrides(nb.base, nb.version!.overrides)).toEqual(nb.design);
  }, 60_000);

  it('a card generated again from review joins its run, and the run settles only when it finishes', async () => {
    const job = (cardId: string) => ({ type: 'ai.image' as const, executor: 'companion' as const, cardId, input: { meta: { cardId } } });
    const { batch, jobs } = await enqueueBatch(ctx, 'prj_review', 'generate', 'Generating 2 backgrounds', [job('a'), job('b')]);
    const [extra] = await appendToBatch(ctx, batch.id, [job('a')]);
    const b1 = (await db.get<{ total: number; jobIds: string[]; status: string }>(P.batch(batch.id)))!;
    expect(b1.total).toBe(3);
    expect(b1.jobIds).toEqual([...jobs.map((j) => j.id), extra.id]);
    expect((await db.get<Job>(P.job(extra.id)))!.batchId).toBe(batch.id);
    for (const j of jobs) await completeJob(db, j, { kind: 'images', assetIds: [] });
    expect((await db.get<{ status: string }>(P.batch(batch.id)))!.status).toBe('running');
    await completeJob(db, extra, { kind: 'images', assetIds: [] });
    expect((await db.get<{ status: string }>(P.batch(batch.id)))!.status).toBe('completed');
  });

  it('cancelling a run stops what is left, keeps what was made and is not counted as a failure', async () => {
    const job = (cardId: string) => ({ type: 'ai.image' as const, executor: 'companion' as const, cardId, input: { meta: { cardId, assetIds: [] as string[] } } });
    const { batch, jobs } = await enqueueBatch(ctx, 'prj_cancel', 'generate', 'Generating 4 backgrounds', [job('a'), job('b'), job('c'), job('d')]);
    await completeJob(db, jobs[0], { kind: 'images', assetIds: ['ast_kept'] });          // a: finished
    const running = (await claimCompanionJob(db, 'dev_1', ['ai.image']))!;                // one more is in progress
    expect(jobs.slice(1).map((j) => j.id)).toContain(running.id);
    const r = await cancelBatch(ctx, batch.id);
    expect(r).toEqual({ cancelled: 3 });
    const status = async (id: string) => (await db.get<Job>(P.job(id)))!.status;
    expect(await status(jobs[0].id)).toBe('completed');                                   // made images stay
    expect(await Promise.all(jobs.slice(1).map((j) => status(j.id)))).toEqual(['cancelled', 'cancelled', 'cancelled']);   // the running one too
    expect((await db.get<Job>(P.job(running.id)))!.claimedBy).toBe('dev_1');             // the companion can still ask and see it
    expect(await claimCompanionJob(db, 'dev_1', ['ai.image'])).toBeNull();                // nothing left to take
    expect(await db.get(P.batch(batch.id))).toMatchObject({ status: 'cancelled', completed: 1, failed: 0, cancelled: 3, total: 4 });
    expect(await cancelBatch(ctx, batch.id)).toEqual({ cancelled: 0 });                  // cancelling again changes nothing
    // generating one card again afterwards joins the same run
    const [again] = await appendToBatch(ctx, batch.id, [job('b')]);
    expect(await db.get(P.batch(batch.id))).toMatchObject({ status: 'running', total: 5 });
    await completeJob(db, again, { kind: 'images', assetIds: [] });
    expect(await db.get(P.batch(batch.id))).toMatchObject({ status: 'cancelled', completed: 2, cancelled: 3, total: 5 });
  });

  it('sheet import: one card per row in chunks; a chunk sent again lands on the same cards', async () => {
    await seedRecipes(ctx);
    const layers = { background: true, gradient: true, logo: true, headline: true, subheading: false };
    const project = await createProject(ctx, { name: 'Listing copy', inputType: 'sheet', recipeId: 'arnifi-light', width: 1600, height: 670, layers, provider: 'none', namingTemplate: '{file}' });
    const rows = Array.from({ length: 150 }, (_, i) => SheetRowInput.parse({
      row: i + 2, position: i + 1, heading: `Card ${i + 1}`, subheading: `Key line ${i + 1}`, country: 'United Arab Emirates', slug: `card-${i + 1}`, imagePrompt: i % 2 ? '' : `Photo for card ${i + 1}`,
    }));
    const chunk = (from: number, to: number) => ({ importId: 'emu00001', file: 'Listing copy.xlsx', sheet: 'Listings', rows: rows.slice(from, to), last: to === rows.length });
    expect(await importSheetRows(ctx, project.id, chunk(0, 100))).toEqual({ created: 100, total: null });
    expect(await importSheetRows(ctx, project.id, chunk(0, 100))).toEqual({ created: 100, total: null });   // a retry: nothing doubles
    expect(await importSheetRows(ctx, project.id, chunk(100, 150))).toEqual({ created: 50, total: 150 });   // the last chunk counts
    const cards = await listCards(ctx, project.id);
    expect(cards.map((c) => c.order)).toEqual(rows.map((r) => r.position));
    expect(new Set(cards.map((c) => c.status))).toEqual(new Set(['needs_image']));
    expect(cards[0]).toMatchObject({ name: 'Card 1', imagePrompt: 'Photo for card 1', sheetRow: { file: 'Listing copy.xlsx', sheet: 'Listings', row: 2, slug: 'card-1' } });
    expect((await getProject(ctx, project.id)).stats).toMatchObject({ total: 150, needsImage: 150 });
    const b = await getCardBundle(ctx, project.id, cards[149].id);
    expect(b.page).toMatchObject({ h1: 'Card 150', country: 'United Arab Emirates' });
    expect((b.design.layers.find((l) => l.id === 'subheading') as TextLayer)).toMatchObject({ text: 'Key line 150', visible: false });
    // a sheet project's export is named after the file name column and carries INDEX.csv
    const exp = await createExport(ctx, project.id, { scope: 'all', format: 'jpg', scale: 1 });
    expect(exp.options).toMatchObject({ csv: true, namingTemplate: '{file}' });
    expect(exp.files).toHaveLength(150);
    // rows only fill a project started from a sheet
    const other = await createProject(ctx, { name: 'Links', inputType: 'url', recipeId: 'arnifi-light', width: 1600, height: 1000, layers, provider: 'none' });
    await expect(importSheetRows(ctx, other.id, chunk(0, 1))).rejects.toThrow(/Import from sheet/);

    // "Generate new backgrounds" on 200 of them (a ChatGPT companion online): each job asks for its
    // row's image prompt when the run follows the brief, and for the run's prompt when one is written
    const now = new Date().toISOString();
    await db.set(P.device('dev_sheet'), { id: 'dev_sheet', name: 'Mac', platform: 'darwin', tokenHash: 'x', pairedAt: now, lastSeenAt: now, revokedAt: null, report: null });
    await db.set(P.connection('openai'), { id: 'openai', provider: 'openai', mode: 'local-companion', status: 'connected', planLabel: 'ChatGPT plan', accountLabel: null,
      capabilities: { ...NO_CAPABILITIES, imageGeneration: true, imageEditing: true, subscriptionBacked: true, localExecution: true }, deviceId: 'dev_sheet', cli: null, usageLimit: null, lastCheckedAt: now, updatedAt: now });
    await updateProject(ctx, project.id, { provider: 'chatgpt' });
    const run = cards.slice(0, 2).map((c) => c.id);
    const brief = await createGenerateJobs(ctx, project.id, { cardIds: run, prompt: '', variations: 1, mode: 'generate', autoUse: false, review: true, urls: {} });
    const meta = (j: Job) => (j.input as { meta: { cardId: string; request: string; composedPrompt: string } }).meta;
    expect(brief.jobs.map((j) => [meta(j).cardId, meta(j).request])).toEqual([[run[0], 'Photo for card 1'], [run[1], '']]);
    expect(meta(brief.jobs[0]).composedPrompt.endsWith('USER REQUEST\nPhoto for card 1')).toBe(true);
    expect(meta(brief.jobs[1]).composedPrompt.endsWith('USER REQUEST\nA new background for "Card 2" that fits the brief.')).toBe(true);
    const own = await createGenerateJobs(ctx, project.id, { cardIds: run, prompt: 'Dubai skyline at dusk', variations: 1, mode: 'generate', autoUse: false, review: true, urls: {} });
    expect(own.jobs.map((j) => meta(j).request)).toEqual(['Dubai skyline at dusk', 'Dubai skyline at dusk']);
    const big = await createGenerateJobs(ctx, project.id, { cardIds: cards.slice(0, 150).map((c) => c.id), prompt: '', variations: 1, mode: 'generate', autoUse: false, review: true, urls: {} });
    expect(big.jobs.map((j) => j.cardId)).toEqual(cards.slice(0, 150).map((c) => c.id));   // in the order asked, though read in parallel
    expect(big.jobs.filter((j) => meta(j).request).length).toBe(75);
  }, 120_000);

  it("a project's job strip reads only unfinished jobs and the last day's failures, newest first", async () => {
    const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600_000).toISOString();
    const put = (id: string, projectId: string, status: Job['status'], hoursAgo: number) =>
      db.set(P.job(id), { id, projectId, status, type: 'render', executor: 'functions', createdAt: at(hoursAgo), updatedAt: at(hoursAgo) });
    await Promise.all([
      put('job_strip_queued', 'prj_strip', 'queued', 0.1),
      put('job_strip_running', 'prj_strip', 'running', 0.2),
      put('job_strip_paused', 'prj_strip', 'paused', 0.3),
      put('job_strip_failed', 'prj_strip', 'failed', 2),
      put('job_strip_done', 'prj_strip', 'completed', 0.05),        // finished: not read at all
      put('job_strip_cancelled', 'prj_strip', 'cancelled', 0.05),
      put('job_strip_old_failed', 'prj_strip', 'failed', 30),       // older than a day
      put('job_strip_other', 'prj_strip_other', 'queued', 0.1),     // another project
    ]);
    expect((await activeJobs(db, 'prj_strip')).map((j) => j.id)).toEqual(['job_strip_queued', 'job_strip_running', 'job_strip_paused', 'job_strip_failed']);
  });
});
