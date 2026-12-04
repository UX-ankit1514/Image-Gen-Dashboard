/**
 * "Keep the current image, change the name" for a few cards of a sheet project (see
 * packages/firestore/src/services/rebuild.ts). Per card:
 *
 *   1. read the row's page and find the image it shows (the listing card and the page hero);
 *   2. keep that image as a reference, so the review shows live and new side by side;
 *   3. find the earlier card it is (by the file name the site kept) and rebuild that card exactly;
 *      the rebuild is compared with the live image, and only a match is trusted (relight.py's verify);
 *   4. build the same card with the new name as the card's next version, and render its preview.
 *
 * A live image that is not an earlier card has the old name baked in and no clean photo: the card
 * says so and waits (AI erase-and-retype). Cards that are no longer pending are skipped, so a job
 * delivered twice changes nothing.
 */
import sharp from 'sharp';
import { diffOverrides } from '@acs/renderer';
import { diffImages } from '@acs/raster';
import {
  P, createAssetDoc, getProject, jobOp, liveDesign, listCardSources, makeJob, matchSources, queueIngest, rebuildInfo, recomputeStats,
  renamedDesign, revisionCached, type Ctx,
} from '@acs/firestore';
import { arnifiDetail, liveImageOf, safeFetch } from '@acs/scraper';
import { friendly, IMAGE_EXT, IMAGE_MIME, MAX_REMOTE_BYTES, newId, nowIso, sniffImage } from '@acs/shared';
import { projectKey } from '@acs/storage';
import { REBUILD_EXACT, REBUILD_MISMATCH, VERIFY_SIZE, type Asset, type Card, type CardSource, type CardVersion, type CardWarning, type Design, type Job, type RebuildInfo, type SourcePage, type TextLayer } from '@acs/types';
import { fontCss, rasterizer, store, WS } from '../env';
import { resolverFor } from './resolve';

const PAGE_BYTES = 12 * 1024 * 1024;

/** Both images at thumbnail size, so the site's re-compression noise averages out (see REBUILD_EXACT). */
const thumb = (b: Buffer) => sharp(b).removeAlpha().resize(VERIFY_SIZE.width, VERIFY_SIZE.height, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer();

async function renderJpg(ctx: Ctx, d: Design) {
  const { resolveSrc, pending } = await resolverFor(ctx, d, 'original');
  if (pending.length) throw new Error(`the clean photo is still being processed (${pending.join(', ')}); try again in a minute`);
  const r = await (await rasterizer()).render(d, { resolveSrc, fontCss: fontCss(), scale: 1, format: 'jpg', quality: 91 });
  if (r.broken.length) throw new Error('the clean photo could not be loaded for the comparison');
  return r.buffer;
}

/** The live image, kept as a reference asset of the project (ingest adds its thumbnail and preview). */
async function keepLiveImage(ctx: Ctx, projectId: string, url: string, bytes: Uint8Array, cardName: string) {
  const kind = sniffImage(bytes);
  if (!kind || kind === 'svg') return null;
  const id = newId('ast');
  const key = projectKey(WS, projectId, 'references', `${id}.${IMAGE_EXT[kind]}`);
  await store().put(key, bytes, IMAGE_MIME[kind]);
  const asset = await createAssetDoc(ctx, {
    id, projectId, type: 'reference', source: 'website', role: 'banner', sourcePageId: null, sourceUrl: url,
    name: `Live image: ${cardName}`.slice(0, 120), storageKey: key, thumbKey: null, previewKey: null, width: 0, height: 0,
    mimeType: IMAGE_MIME[kind], bytes: bytes.length, sha256: null, dhash: null, inkScore: null, flags: {}, analysis: null, status: 'pending', error: null,
  } as Omit<Asset, 'id' | 'workspaceId' | 'createdAt'> & { id: string });
  await queueIngest(ctx, asset);
  return asset.id;
}

async function rebuildOne(ctx: Ctx, projectId: string, card: Card, sources: CardSource[]) {
  const page = card.sourcePageId ? await ctx.db.get<SourcePage>(P.page(projectId, card.sourcePageId)) : null;
  const title = (page?.h1 || card.name).trim();
  const ref = card.sheetRow ? `sheet row ${card.sheetRow.row}` : 'sheet';
  const settle = async (info: RebuildInfo, patch: Partial<Card> = {}) => {
    await ctx.db.update(P.card(projectId, card.id), { rebuild: info, updatedAt: nowIso(), ...patch });
    return { cardId: card.id, status: info.status, note: info.note };
  };
  const waiting = (code: CardWarning['code'], message: string): Partial<Card> => ({ status: 'needs_image', warnings: [{ code, severity: 'warning', message }] });

  const url = page?.url ?? '';
  const detail = url ? arnifiDetail(url) : null;
  if (!detail) {
    const note = url ? 'The link is not an arnifi.com product or service page, so there is no image to keep.' : 'The sheet has no page link for this row.';
    return settle(rebuildInfo({ status: 'no_live_image', note }), waiting('failed_scrape', note));
  }

  // 1–2. the page and the image it shows
  let liveUrl: string | null = null;
  let liveBytes: Uint8Array | null = null;
  let liveAssetId: string | null = null;
  try {
    const html = new TextDecoder().decode((await safeFetch(url, { maxBytes: PAGE_BYTES, accept: 'text/html' })).bytes);
    liveUrl = liveImageOf(html, detail);
    if (liveUrl) {
      liveBytes = (await safeFetch(liveUrl, { maxBytes: MAX_REMOTE_BYTES })).bytes;
      // checked again and the page still shows the same image: the copy kept last time serves
      liveAssetId = card.rebuild?.liveAssetId && card.rebuild.liveImageUrl === liveUrl ? card.rebuild.liveAssetId
        : await keepLiveImage(ctx, projectId, liveUrl, liveBytes, card.name);
    }
  } catch (err) {
    console.error(`rebuild ${card.id}: reading ${url} failed`, err);
    if (!liveUrl) {
      const note = `The page could not be read: ${friendly(err)}`;
      return settle(rebuildInfo({ status: 'no_live_image', note }), waiting('failed_scrape', note));
    }
  }
  const base = { liveImageUrl: liveUrl, liveAssetId };

  // 3. which earlier card is it, proven by rebuilding it
  const match = matchSources(sources, liveUrl, detail.slug);
  if (!match) {
    if (!liveUrl) {
      const note = 'The page shows no image the studio could read, and no earlier card is known for it.';
      return settle(rebuildInfo({ ...base, status: 'no_live_image', note }), waiting('failed_scrape', note));
    }
    const note = 'The live image has the old name in it and no clean photo is known for it, so it needs AI erase-and-retype.';
    return settle(rebuildInfo({ ...base, status: 'no_clean_photo', note }), waiting('old_name_in_image', note));
  }

  let best: { source: CardSource; mean: number | null } = { source: match.sources[0], mean: null };
  if (liveBytes) {
    const tried: { source: CardSource; mean: number }[] = [];
    const live = await thumb(Buffer.from(liveBytes));
    for (const s of match.sources.slice(0, 3)) {
      const d = await diffImages(await thumb(await renderJpg(ctx, liveDesign(s))), live);
      tried.push({ source: s, mean: Math.round(d.mean * 100) / 100 });
    }
    tried.sort((a, b) => a.mean - b.mean);
    best = tried[0];
  }
  const found = { ...base, sourceId: best.source.id, sourceFile: best.source.file, matchedBy: match.by, verifyMean: best.mean, oldTitle: best.source.title };
  if (best.mean !== null && best.mean > REBUILD_MISMATCH) {
    const note = `${best.source.file} was found for this image, but rebuilding it doesn't reproduce the live image (${best.mean.toFixed(1)}/255 apart): the site shows an edited version. It needs AI erase-and-retype.`;
    return settle(rebuildInfo({ ...found, status: 'mismatch', note }), waiting('old_name_in_image', note));
  }

  // 4. the same card with the new name, as the card's next version
  const project = await getProject(ctx, projectId);
  const rev = await revisionCached(ctx, projectId, project.defaultsRev);
  const design = renamedDesign(best.source, title, ref);
  const t = nowIso();
  const version: CardVersion = {
    id: newId('ver'), cardId: card.id, projectId, number: card.versionCount + 1, width: design.canvas.width, height: design.canvas.height,
    overrides: diffOverrides(rev.base, design), defaultsRev: rev.id, previewKey: null, thumbKey: null,
    reason: `Rebuilt from the clean photo of ${best.source.file} with the new name`, actor: ctx.actor, provider: null, prompt: null, jobId: null,
    parentVersionId: card.currentVersionId, createdAt: t,
  };
  const warnings: CardWarning[] = [];
  let note = best.mean === null
    ? `Rebuilt from ${best.source.file}, found by the page link only: the page's image couldn't be read to confirm it. Check it against the page.`
    : best.mean <= REBUILD_EXACT
      ? `Rebuilt from ${best.source.file}; the old card rebuilt from it matches the live image (${best.mean.toFixed(2)}/255).`
      : `Rebuilt from ${best.source.file}; the live image differs a little from the old card rebuilt from it (${best.mean.toFixed(1)}/255), so check it.`;
  if (best.mean === null || best.mean > REBUILD_EXACT) warnings.push({ code: 'rebuild_unverified', severity: 'warning', message: note });
  const kept = (design.layers.find((l) => l.id === 'subheading') as TextLayer | undefined)?.text;
  if (kept) note += ` Key line kept: “${kept}”.`;
  await ctx.db.commit([
    { kind: 'create', path: P.version(projectId, card.id, version.id), data: version },
    jobOp(makeJob(ctx, { type: 'render', projectId, cardId: card.id, input: { projectId, cardId: card.id, versionId: version.id, purpose: 'preview' } })),
  ]);
  return settle(rebuildInfo({ ...found, status: 'rebuilt', note }), {
    currentVersionId: version.id, versionCount: version.number, backgroundAssetId: best.source.photoAssetId, status: 'draft', stage: 'image_ready',
    warnings, sourceLabel: 'Rebuilt', thumbKey: null, previewKey: null,
  });
}

export async function rebuild(ctx: Ctx, job: Job) {
  const { projectId, cardIds } = job.input as { projectId: string; cardIds: string[] };
  const sources = await listCardSources(ctx);
  const results: Record<string, unknown>[] = [];
  for (const id of cardIds) {
    const card = await ctx.db.get<Card>(P.card(projectId, id));
    if (!card || card.rebuild?.status !== 'pending') { results.push({ cardId: id, skipped: true }); continue; }
    try {
      results.push(await rebuildOne(ctx, projectId, card, sources));
    } catch (err) {
      console.error(`rebuild ${id} failed`, err);
      const note = `The rebuild failed: ${friendly(err)}`;
      await ctx.db.update(P.card(projectId, id), { rebuild: rebuildInfo({ status: 'no_live_image', note }), status: 'needs_image', warnings: [{ code: 'failed_render', severity: 'error', message: note }] });
      results.push({ cardId: id, status: 'failed', note });
    }
  }
  await recomputeStats(ctx, projectId);
  return { cards: results };
}
