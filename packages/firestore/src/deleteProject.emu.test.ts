/**
 * Deleting a project against the Firestore emulator (skipped unless FIRESTORE_EMULATOR_HOST is set),
 * in a throwaway emulator project, with an in-memory file store.
 */
import { describe, expect, it } from 'vitest';
import type { Asset, AuditEvent, Card, Job, Project } from '@acs/types';
import { RestDb } from './rest';
import { P } from './paths';
import { ctxOf } from './services/context';
import { createAssetDoc } from './services/sources';
import { createBlankCard } from './services/cards';
import { createProject, duplicateProject, getProject, listProjects } from './services/projects';
import { deleteProjectEverywhere, projectPrefix, requestProjectDelete } from './services/deleteProject';
import { seedRecipes } from './services/recipes';
import { makeJob } from './services/jobs';

const host = process.env.FIRESTORE_EMULATOR_HOST;
const d = host ? describe : describe.skip;

d('deleting a project (emulator)', () => {
  const db = new RestDb({ projectId: `demo-test-del-${Date.now()}`, emulatorHost: host });
  const ctx = ctxOf(db);
  const layers = { background: true, gradient: true, logo: true, headline: true, subheading: true };

  async function asset(projectId: string | null, name: string) {
    const key = projectId ? `${projectPrefix(ctx.ws, projectId)}uploaded/${name}.jpg` : `ws/${ctx.ws}/global/${name}.jpg`;
    return createAssetDoc(ctx, {
      projectId, type: 'image', source: projectId ? 'upload' : 'import', role: null, sourcePageId: null, sourceUrl: null, name, storageKey: key,
      thumbKey: key.replace('.jpg', '.thumb.webp'), previewKey: key.replace('.jpg', '.preview.webp'), width: 1600, height: 1000, mimeType: 'image/jpeg',
      bytes: 1, sha256: null, dhash: null, inkScore: null, flags: {}, analysis: null, status: 'ready', error: null,
    } as Omit<Asset, 'id' | 'workspaceId' | 'createdAt'>);
  }

  it('removes every document and file, keeps what a duplicate and other projects use', async () => {
    await seedRecipes(ctx);
    const a = await createProject(ctx, { name: 'To delete', inputType: 'upload', recipeId: 'arnifi-light', width: 1600, height: 1000, layers, provider: 'none' });
    const shared = await asset(a.id, 'shared');        // a duplicate will show it
    const own = await asset(a.id, 'own');              // only this project uses it (its card and page come after the duplicate)
    const global = await asset(null, 'clean-photo');   // a global clean photo (keep the current image)
    const c1 = await createBlankCard(ctx, a.id, { name: 'One', backgroundAssetId: shared.id });
    await createBlankCard(ctx, a.id, { name: 'Three', backgroundAssetId: global.id });
    // a duplicate shows the original's images (it copies cards and pages, not files)
    const b = await duplicateProject(ctx, a.id, 'The duplicate');
    const other = await createProject(ctx, { name: 'Unrelated', inputType: 'blank', recipeId: 'arnifi-light', width: 1600, height: 1000, layers, provider: 'none' });
    // added after duplicating, so only this project has them: a page with a snapshot, feedback, shared collections, activity
    await createBlankCard(ctx, a.id, { name: 'Two', backgroundAssetId: own.id });
    await db.set(P.page(a.id, 'pg1'), { id: 'pg1', projectId: a.id, images: [{ url: '', role: 'banner', assetId: own.id }] });
    await db.set(`${P.snapshots(a.id, 'pg1')}/s1`, { id: 's1' });
    await db.set(P.feedbackDoc(a.id, c1.id, 'f1'), { id: 'f1' });
    for (const [col, id] of [[P.scan('sc_del'), 'sc_del'], [P.batch('bt_del'), 'bt_del'], [P.export('ex_del'), 'ex_del']] as const) await db.set(col, { id, projectId: a.id, createdAt: '2026-12-04T00:00:00Z' });
    await db.set(P.audit('aud_card_del'), { id: 'aud_card_del', type: 'card.approved', entity: 'card', entityId: c1.id, data: { projectId: a.id }, createdAt: '2026-12-04T00:00:00Z' } satisfies Partial<AuditEvent>);
    const queued = makeJob(ctx, { type: 'render', projectId: a.id, input: {} });
    await db.create(P.job(queued.id), queued);

    const files = new Set([
      shared.storageKey, shared.thumbKey!, shared.previewKey!, own.storageKey, own.thumbKey!, own.previewKey!,
      `${projectPrefix(ctx.ws, a.id)}previews/x.jpg`, `${projectPrefix(ctx.ws, a.id)}exports/ex_del/a.zip`,
      global.storageKey, `${projectPrefix(ctx.ws, b.id)}previews/y.jpg`, `${projectPrefix(ctx.ws, other.id)}previews/z.jpg`,
    ]);
    const store = {
      list: async (prefix: string) => [...files].filter((k) => k.startsWith(prefix)),
      deleteMany: async (keys: string[]) => { for (const k of keys) files.delete(k); },
    };

    // the request: hidden at once, queued work stopped, one job queued
    const req = await requestProjectDelete(ctx, a.id);
    expect(req).toMatchObject({ status: 'deleting', already: false });
    await expect(getProject(ctx, a.id)).rejects.toThrow();
    expect((await listProjects(ctx, true)).map((p) => p.id)).not.toContain(a.id);
    expect((await db.get<Job>(P.job(queued.id)))?.status).toBe('cancelled');
    const job = await db.get<Job>(P.job((req as { jobId: string }).jobId));
    expect(job).toMatchObject({ type: 'project.delete', projectId: null, input: { projectId: a.id } });
    expect(await requestProjectDelete(ctx, a.id)).toMatchObject({ already: true });

    // the job
    const r = await deleteProjectEverywhere(ctx, a.id, store, { selfJobId: job!.id, waitMs: 0 });
    expect(r).toMatchObject({ projectId: a.id, keptForOtherProjects: { [shared.id]: b.id }, stillRunning: 0 });

    // documents: nothing left under the project or pointing at it
    expect(await db.get(P.project(a.id))).toBeNull();
    for (const sub of ['cards', 'pages', 'revisions', 'changes', 'references', 'suggestions']) expect(await db.query(`projects/${a.id}/${sub}`)).toEqual([]);
    expect(await db.query(P.versions(a.id, c1.id))).toEqual([]);
    expect(await db.query(P.feedback(a.id, c1.id))).toEqual([]);
    expect(await db.query(P.snapshots(a.id, 'pg1'))).toEqual([]);
    for (const col of [P.scans, P.batches, P.exports, P.jobs, P.assets]) expect(await db.query(col, { where: [['projectId', '==', a.id]] })).toEqual([]);
    const events = await db.query<AuditEvent>(P.audits);
    expect(events.filter((e) => e.entityId === a.id).map((e) => e.type)).toEqual(['project.deleted']);
    expect(events.find((e) => e.id === 'aud_card_del')).toBeUndefined();
    expect(await db.get(P.job(job!.id))).not.toBeNull();     // the delete job's own record stays

    // assets: the shared image now belongs to the duplicate; the global one is untouched
    expect(await db.get<Asset>(P.asset(own.id))).toBeNull();
    expect((await db.get<Asset>(P.asset(shared.id)))?.projectId).toBe(b.id);
    expect((await db.get<Asset>(P.asset(global.id)))?.projectId).toBeNull();
    expect((await db.query<Card>(P.cards(b.id))).map((c) => c.backgroundAssetId)).toContain(shared.id);

    // files: the project's folder is empty except the duplicate's image; nothing else touched
    expect([...files].filter((k) => k.startsWith(projectPrefix(ctx.ws, a.id))).sort()).toEqual([shared.previewKey, shared.storageKey, shared.thumbKey].sort());
    for (const k of [global.storageKey, `${projectPrefix(ctx.ws, b.id)}previews/y.jpg`, `${projectPrefix(ctx.ws, other.id)}previews/z.jpg`]) expect(files.has(k)).toBe(true);
    expect((await db.get<Project>(P.project(b.id)))?.status).toBe('active');

    // run again (a retried job): nothing to do
    expect(await deleteProjectEverywhere(ctx, a.id, store, { waitMs: 0 })).toEqual({ skipped: 'already deleted' });

    // deleting the duplicate later also removes the image it inherited, from the original's folder
    await requestProjectDelete(ctx, b.id);
    await deleteProjectEverywhere(ctx, b.id, store, { waitMs: 0 });
    expect(await db.get(P.asset(shared.id))).toBeNull();
    expect([...files].filter((k) => k.startsWith(projectPrefix(ctx.ws, a.id)) || k.startsWith(projectPrefix(ctx.ws, b.id)))).toEqual([]);
    expect(files.has(global.storageKey)).toBe(true);
  });

  it('never deletes a project nobody asked to delete', async () => {
    const p = await createProject(ctx, { name: 'Keep me', inputType: 'blank', recipeId: 'arnifi-light', width: 1600, height: 1000, layers, provider: 'none' });
    await expect(deleteProjectEverywhere(ctx, p.id, { list: async () => [], deleteMany: async () => {} }, { waitMs: 0 })).rejects.toThrow(/not marked/);
    expect((await db.get<Project>(P.project(p.id)))?.status).toBe('active');
  });
});
