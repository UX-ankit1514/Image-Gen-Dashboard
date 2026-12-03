/**
 * "Import from sheet": each mapped row becomes a page (its context, so the AI prompt knows the
 * service, country, category, authority and highlights) and a card with the row's heading and key
 * line on the project's layers. Cards start without a background (needs image) so "Generate new
 * backgrounds" can make one per row; a row's image prompt becomes that card's own request.
 *
 * Rows arrive in chunks (SHEET_CHUNK). Each chunk is one atomic write, and every id is derived from
 * the import and the row, so a chunk sent twice (a retry after a lost response) lands on the same
 * documents instead of duplicating cards.
 */
import { diffOverrides, updateLayer } from '@acs/renderer';
import { invalid, nowIso, slugify } from '@acs/shared';
import type { Card, CardVersion, CardWarning, DefaultsRevision, ImportSheetBody, SheetRow, SourcePage, TextLayer } from '@acs/types';
import type { WriteOp } from '../db';
import { P } from '../paths';
import { audit } from './audit';
import { keyLineOf } from './cards';
import type { Ctx } from './context';
import { getProject, getRevision, recomputeStats } from './projects';
import { makeJob } from './jobs';
import { rebuildInfo } from './rebuild';

/** Cards per "keep the current image" job: each reads a page, compares and renders (≈ 5 s a card). */
export const REBUILD_PER_JOB = 4;

/** A stable id from the import and the row: the same row sent again maps to the same document. */
export async function sheetDocId(prefix: string, key: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return `${prefix}_${[...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export const SHEET_MISSING_IMAGE: CardWarning = { code: 'missing_image', severity: 'warning', message: 'No background yet. Generate one, or replace it with an image.' };

export interface SheetRowDocsInput {
  projectId: string;
  rev: DefaultsRevision;
  importId: string;
  file: string;
  sheet: string;
  row: SheetRow;
  ids: { page: string; card: string; version: string };
  actor: string;
  now: string;
}

/** The row's context, shaped like a scanned page so the prompt composer and the editor read it as one. */
export function sheetPage(x: Omit<SheetRowDocsInput, 'rev' | 'ids' | 'actor'> & { id: string }): SourcePage {
  const r = x.row;
  return {
    id: x.id, projectId: x.projectId, scanId: 'sheet', url: r.url, slug: slugify(r.slug || r.heading), pageType: 'detail',
    title: r.heading, name: r.heading, h1: r.heading, subheading: r.subheading,
    highlights: r.highlights.map((title) => ({ title, desc: '' })), benefits: [],
    country: r.country || null, jurisdiction: r.authority || null, authority: r.authority || null, category: r.category || null,
    price: null, estTime: null, images: [], relatedLinks: [],
    rawMetadata: { source: 'sheet', file: x.file, sheet: x.sheet, row: r.row, position: r.position, importId: x.importId, ...(r.currentName ? { currentName: r.currentName } : {}) },
    status: 'ok', error: null, contentHash: '', lastScannedAt: x.now,
  };
}

/** Page, card and V1 for one row. Pure, so the mapping is tested without a database. */
export function sheetRowDocs(x: SheetRowDocsInput): { page: SourcePage; card: Card; version: CardVersion } {
  const r = x.row;
  const page = sheetPage({ ...x, id: x.ids.page });
  const where = `sheet row ${r.row}`;
  // the row's own words go on the card's layers; visibility stays as the project's layer switches set it
  let d = x.rev.base;
  d = updateLayer(d, 'headline', { text: r.heading, provenance: { kind: 'imported', original: r.heading, ref: where } } as Partial<TextLayer>);
  // no key line in the row: the same fallback as a scanned page (first highlight, authority, country)
  const key = r.subheading ? { text: r.subheading, provenance: { kind: 'imported' as const, original: r.subheading, ref: where } } : keyLineOf(page);
  d = updateLayer(d, 'subheading', { text: key.text, provenance: key.provenance } as Partial<TextLayer>);

  const card: Card = {
    id: x.ids.card, projectId: x.projectId, sourcePageId: page.id, name: r.heading.slice(0, 160), slug: slugify(r.slug || r.heading),
    order: r.position, status: 'needs_image', stage: 'imported', currentVersionId: x.ids.version, approvedVersionId: null, versionCount: 1,
    draft: null, draftRev: null, draftUpdatedAt: null, dirty: false, backgroundAssetId: null, thumbKey: null, previewKey: null,
    warnings: [SHEET_MISSING_IMAGE], sourceLabel: 'Sheet',
    sheetRow: { file: x.file, sheet: x.sheet, row: r.row, slug: r.slug || null },
    imagePrompt: r.imagePrompt || null,
    createdAt: x.now, updatedAt: x.now,
  };
  const version: CardVersion = {
    id: x.ids.version, cardId: card.id, projectId: x.projectId, number: 1, width: d.canvas.width, height: d.canvas.height,
    overrides: diffOverrides(x.rev.base, d), defaultsRev: x.rev.id, previewKey: null, thumbKey: null,
    reason: `Imported from ${where}`, actor: x.actor, provider: null, prompt: null, jobId: null, parentVersionId: null, createdAt: x.now,
  };
  return { page, card, version };
}

/** One chunk of a sheet import: one atomic write, safe to send again. */
export async function importSheetRows(ctx: Ctx, projectId: string, body: ImportSheetBody) {
  const project = await getProject(ctx, projectId);
  if (project.inputType !== 'sheet') throw invalid('Rows from a sheet can only fill a project started with "Import from sheet".');
  const rev = await getRevision(ctx, projectId, project.defaultsRev);
  const now = nowIso();
  const ops: WriteOp[] = [];
  const rebuild = project.sheetMode === 'rebuild';
  const cardIds: string[] = [];
  for (const row of body.rows) {
    const key = `${projectId}:${body.importId}:${row.row}`;
    const ids = { page: await sheetDocId('pg', key), card: await sheetDocId('card', key), version: await sheetDocId('ver', key) };
    const { page, card, version } = sheetRowDocs({ projectId, rev, importId: body.importId, file: body.file, sheet: body.sheet, row, ids, actor: ctx.actor, now });
    if (rebuild) {
      // the image comes from the row's page: no "generate one" warning while it is being read
      card.rebuild = rebuildInfo({ status: 'pending', note: row.url ? 'Reading the live page' : 'No page link in the sheet' });
      card.warnings = [];
    }
    ops.push({ kind: 'set', path: P.page(projectId, page.id), data: page });
    ops.push({ kind: 'set', path: P.card(projectId, card.id), data: card });
    ops.push({ kind: 'set', path: P.version(projectId, card.id, version.id), data: version });
    cardIds.push(card.id);
  }
  // one job per few cards; ids come from the rows, so a chunk sent again rewrites the same jobs (and
  // the job skips cards that are no longer pending), never doubles them
  if (rebuild) {
    for (let i = 0; i < cardIds.length; i += REBUILD_PER_JOB) {
      const ids = cardIds.slice(i, i + REBUILD_PER_JOB);
      const job = { ...makeJob(ctx, { type: 'sheet.rebuild', projectId, input: { projectId, cardIds: ids } }), id: await sheetDocId('job', `${projectId}:${body.importId}:rebuild:${ids[0]}`) };
      ops.push({ kind: 'set', path: P.job(job.id), data: job });
    }
  }
  // SHEET_CHUNK rows are 300 writes: one commit, so a chunk is all in or all out
  for (let i = 0; i < ops.length; i += 450) await ctx.db.commit(ops.slice(i, i + 450));
  await ctx.db.update(P.project(projectId), { lastEditedAt: now });
  // counting reads every card, so it happens once per import (5,000 rows: 5,000 reads, not 127,500);
  // an import left unfinished is counted again by the next change to any of its cards
  const stats = body.last ? await recomputeStats(ctx, projectId) : null;
  const rows = body.rows.map((r) => r.row);
  await audit(ctx, 'cards.created', 'project', projectId, { count: body.rows.length, source: 'sheet', file: body.file, rows: `${Math.min(...rows)}–${Math.max(...rows)}` });
  return { created: body.rows.length, total: stats?.total ?? null };
}
