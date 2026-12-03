/**
 * Deleting a project for good: from the studio, the database and file storage.
 *
 * `requestProjectDelete` (the API) marks the project 'deleting', which hides it everywhere at once,
 * stops its queued work and queues one 'project.delete' job. The job (`deleteProjectEverywhere`)
 * removes the data in the background, because a big project is thousands of documents and files:
 *
 *   1. its queued jobs are cancelled again, and running ones get a short while to finish;
 *   2. images another project still uses are handed over to it instead of deleted. Duplicating a
 *      project copies its cards, not their images, so a duplicate shows the original's files;
 *   3. every document: cards with their versions and feedback, pages with their snapshots,
 *      revisions, changes, references, suggestions, and the project's assets, scans, batches,
 *      exports, jobs and activity entries;
 *   4. every file in the project's storage folder, plus files of its assets kept elsewhere;
 *   5. the project document, last, so a run cut short is picked up again by the next attempt.
 *
 * Shared things are never touched: global assets (logos, gradients, earlier runs' clean photos used
 * by "keep the current image") and card sources. One "project.deleted" entry stays in the activity
 * log, so there is a record that it was deleted, by whom and when.
 */
import { invalid, notFound, nowIso } from '@acs/shared';
import type { Asset, AuditEvent, Batch, Card, ExportRecord, Job, Project, Scan, SourcePage } from '@acs/types';
import { commitAll, type WriteOp } from '../db';
import { P } from '../paths';
import { audit } from './audit';
import type { Ctx } from './context';
import { makeJob } from './jobs';

/** What the job needs from file storage (the Storage client, or a fake in tests). */
export interface ProjectFiles {
  list(prefix: string): Promise<string[]>;
  deleteMany(keys: string[]): Promise<void>;
}

export const projectPrefix = (ws: string, projectId: string) => `ws/${ws}/project/${projectId}/`;

const OPEN: Job['status'][] = ['queued', 'paused', 'preparing'];

async function cancelOpenJobs(ctx: Ctx, projectId: string, except?: string) {
  const jobs = await ctx.db.query<Job>(P.jobs, { where: [['projectId', '==', projectId]] });
  const t = nowIso();
  const ops: WriteOp[] = jobs.filter((j) => j.id !== except && OPEN.includes(j.status))
    .map((j) => ({ kind: 'update', path: P.job(j.id), data: { status: 'cancelled', error: 'The project was deleted.', updatedAt: t, endedAt: t } }));
  await commitAll(ctx.db, ops);
  return jobs;
}

/** The API side: hide the project now, stop its queued work, and queue the job that deletes it. */
export async function requestProjectDelete(ctx: Ctx, projectId: string) {
  const project = await ctx.db.get<Project>(P.project(projectId));
  if (!project) throw notFound('project');
  if (project.status === 'deleting') return { id: projectId, status: 'deleting' as const, already: true };
  const t = nowIso();
  await ctx.db.update(P.project(projectId), { status: 'deleting', updatedAt: t });
  await cancelOpenJobs(ctx, projectId);
  // the job is not the project's (projectId null): it outlives it, and the project's job sweep leaves it alone
  const job = makeJob(ctx, { type: 'project.delete', projectId: null, input: { projectId, name: project.name, requestedBy: ctx.actor } });
  await ctx.db.create(P.job(job.id), job);
  return { id: projectId, status: 'deleting' as const, jobId: job.id, already: false };
}

async function inBatches<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x); }));
}

export interface DeleteResult {
  projectId: string;
  name: string;
  documents: number;
  files: number;
  /** Images another project still uses, handed over to it (asset id → project id). */
  keptForOtherProjects: Record<string, string>;
  /** Jobs still running when the data went (their record stays until they end). */
  stillRunning: number;
}

/** The job side. Safe to run again: everything it deletes is looked up afresh. */
export async function deleteProjectEverywhere(ctx: Ctx, projectId: string, files: ProjectFiles, opts: { selfJobId?: string; waitMs?: number } = {}): Promise<DeleteResult | { skipped: string }> {
  const project = await ctx.db.get<Project>(P.project(projectId));
  if (!project) return { skipped: 'already deleted' };
  // never delete a project nobody asked to delete (a job queued by mistake, or a restored id)
  if (project.status !== 'deleting') throw invalid('This project is not marked for deletion.');

  // 1. no new work for it; running jobs get a moment to finish so their results don't land after the sweep
  await cancelOpenJobs(ctx, projectId, opts.selfJobId);
  const until = Date.now() + (opts.waitMs ?? 90_000);
  let jobs = await ctx.db.query<Job>(P.jobs, { where: [['projectId', '==', projectId]] });
  while (Date.now() < until && jobs.some((j) => j.status === 'running' && j.id !== opts.selfJobId)) {
    await new Promise((r) => setTimeout(r, 3000));
    jobs = await ctx.db.query<Job>(P.jobs, { where: [['projectId', '==', projectId]] });
  }

  // 2. images other projects still show are handed over, not deleted
  const assets = await ctx.db.query<Asset>(P.assets, { where: [['projectId', '==', projectId]] });
  const ours = new Set(assets.map((a) => a.id));
  const kept = new Map<string, string>();
  const others = (await ctx.db.query<Project>(P.projects)).filter((p) => p.id !== projectId && p.status !== 'deleting');
  await inBatches(others, 4, async (o) => {
    const [cards, pages] = await Promise.all([ctx.db.query<Card>(P.cards(o.id)), ctx.db.query<SourcePage>(P.pages(o.id))]);
    const used = [...cards.map((c) => c.backgroundAssetId), ...pages.flatMap((pg) => (pg.images ?? []).map((i) => i.assetId))];
    for (const id of used) if (id && ours.has(id) && !kept.has(id)) kept.set(id, o.id);
  });
  const keptKeys = new Set<string>();
  const ops: WriteOp[] = [];
  for (const a of assets) {
    if (kept.has(a.id)) {
      ops.push({ kind: 'update', path: P.asset(a.id), data: { projectId: kept.get(a.id)!, sourcePageId: null } });
      for (const k of [a.storageKey, a.thumbKey, a.previewKey]) if (k) keptKeys.add(k);
    } else {
      ops.push({ kind: 'delete', path: P.asset(a.id) });
    }
  }
  // files of deleted assets wherever they are (an asset handed over earlier keeps its old folder)
  const assetKeys = assets.filter((a) => !kept.has(a.id)).flatMap((a) => [a.storageKey, a.thumbKey, a.previewKey]).filter((k): k is string => !!k);

  // 3. documents under the project
  const base = P.project(projectId);
  const cards = await ctx.db.query<Card>(P.cards(projectId));
  await inBatches(cards, 8, async (c) => {
    const [versions, feedback] = await Promise.all([ctx.db.query<{ id: string }>(P.versions(projectId, c.id)), ctx.db.query<{ id: string }>(P.feedback(projectId, c.id))]);
    for (const v of versions) ops.push({ kind: 'delete', path: P.version(projectId, c.id, v.id) });
    for (const f of feedback) ops.push({ kind: 'delete', path: P.feedbackDoc(projectId, c.id, f.id) });
    ops.push({ kind: 'delete', path: P.card(projectId, c.id) });
  });
  const pages = await ctx.db.query<SourcePage>(P.pages(projectId));
  await inBatches(pages, 8, async (pg) => {
    for (const s of await ctx.db.query<{ id: string }>(P.snapshots(projectId, pg.id))) ops.push({ kind: 'delete', path: `${P.snapshots(projectId, pg.id)}/${s.id}` });
    ops.push({ kind: 'delete', path: P.page(projectId, pg.id) });
  });
  for (const sub of ['revisions', 'changes', 'references', 'suggestions']) {
    for (const d of await ctx.db.query<{ id: string }>(`${base}/${sub}`)) ops.push({ kind: 'delete', path: `${base}/${sub}/${d.id}` });
  }

  // …and the project's records in the shared collections
  const [scans, batches, exports] = await Promise.all([
    ctx.db.query<Scan>(P.scans, { where: [['projectId', '==', projectId]] }),
    ctx.db.query<Batch>(P.batches, { where: [['projectId', '==', projectId]] }),
    ctx.db.query<ExportRecord>(P.exports, { where: [['projectId', '==', projectId]] }),
  ]);
  for (const x of scans) ops.push({ kind: 'delete', path: P.scan(x.id) });
  for (const x of batches) ops.push({ kind: 'delete', path: P.batch(x.id) });
  for (const x of exports) ops.push({ kind: 'delete', path: P.export(x.id) });
  const running = jobs.filter((j) => j.status === 'running' && j.id !== opts.selfJobId);
  for (const j of jobs) if (j.id !== opts.selfJobId && j.status !== 'running') ops.push({ kind: 'delete', path: P.job(j.id) });
  // activity: the project's own entries, and its cards' (approved, rejected, restored)
  const events = await ctx.db.query<AuditEvent>(P.audits, { where: [['entityId', '==', projectId]] });
  const cardIds = cards.map((c) => c.id);
  for (let i = 0; i < cardIds.length; i += 30) events.push(...await ctx.db.query<AuditEvent>(P.audits, { where: [['entityId', 'in', cardIds.slice(i, i + 30)]] }));
  for (const e of events) ops.push({ kind: 'delete', path: P.audit(e.id) });
  await commitAll(ctx.db, ops);

  // 4. files: the whole project folder, except what another project now owns
  const folder = (await files.list(projectPrefix(ctx.ws, projectId))).filter((k) => !keptKeys.has(k));
  const allKeys = [...new Set([...folder, ...assetKeys.filter((k) => !keptKeys.has(k))])];
  await files.deleteMany(allKeys);

  // 5. the project itself, last
  await ctx.db.delete(base);
  const result: DeleteResult = {
    projectId, name: project.name, documents: ops.filter((o) => o.kind === 'delete').length + 1, files: allKeys.length,
    keptForOtherProjects: Object.fromEntries(kept), stillRunning: running.length,
  };
  await audit(ctx, 'project.deleted', 'project', projectId, { name: project.name, cards: cards.length, documents: result.documents, files: result.files, keptImages: kept.size });
  return result;
}
