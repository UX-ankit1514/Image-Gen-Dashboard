/**
 * "Keep the current image, change the name" (a sheet project with sheetMode 'rebuild').
 *
 * The images on arnifi.com have the logo, gradient, key line and heading baked in, so a new name
 * can't be written over them. Most were made by the relight run from clean photos that are still
 * known (card sources, imported once). For each row: read the page, find the image it shows, find
 * the card source that image came from (by the file name the site kept), rebuild the old card from
 * it and compare with the live image (the proof it is the right source), then build the same card
 * with the new name. Images with no source are left for AI erase-and-retype.
 *
 * Matching and design building are pure (tested without a database); the job that fetches, renders
 * and compares lives in apps/functions/src/jobs/rebuild.ts.
 */
import { designFromLegacy, type LegacyCard } from '@acs/renderer';
import { nowIso } from '@acs/shared';
import type { CardSource, CardSourceInput, Design, RebuildInfo } from '@acs/types';
import { P } from '../paths';
import type { Ctx } from './context';

// ---------------------------------------------------------------- matching a live image to a source

/** What survives the site's renaming of an uploaded file: "19_difc-category-4-license.jpg" is served as
 *  ".../19_difc_category_4_license_e41daee830.jpg" (and "large_19_…" for the resized copies). */
export function imageKey(urlOrFile: string): string {
  let b = (urlOrFile.split(/[?#]/)[0].split('/').pop() ?? '');
  try { b = decodeURIComponent(b); } catch { /* keep as is */ }
  b = b.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '');
  b = b.replace(/^(large|medium|small|thumbnail)_/, '');
  b = b.replace(/_[0-9a-f]{10}$/, '');
  return b.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** The same file uploaded again ("…_1"), or a copy ("Copy_of_…"), is the same card. */
export function keyVariants(k: string): string[] {
  const out = [k];
  const add = (v: string) => { if (v && !out.includes(v)) out.push(v); };
  add(k.replace(/_\d$/, ''));
  for (const v of [...out]) add(v.replace(/^copy_of_/, ''));
  return out;
}

export interface SourceMatch { sources: CardSource[]; by: 'live-image' | 'page-link' }

/**
 * Card sources that could be the live image. By the live image's file name when it was read (several
 * sources can share a file name, e.g. one page delivered in two formats: the comparison picks); only
 * when the page's image couldn't be read, by the page link. A live image that matches nothing is not
 * an earlier card, even if a source exists for the page: the site has moved on from it.
 */
export function matchSources(sources: CardSource[], liveImageUrl: string | null, pageSlug: string | null): SourceMatch | null {
  if (liveImageUrl) {
    const k = imageKey(liveImageUrl);
    for (const v of keyVariants(k)) {
      const hit = sources.filter((s) => s.key === v);
      if (hit.length) return { sources: hit, by: 'live-image' };
    }
    // a long file name the site shortened: one source whose name starts the same way (40+ characters)
    const long = sources.filter((s) => k.length >= 40 && s.key.length >= 40 && (s.key.startsWith(k) || k.startsWith(s.key)));
    return long.length && new Set(long.map((s) => s.key)).size === 1 ? { sources: long, by: 'live-image' } : null;
  }
  const slug = (pageSlug ?? '').toLowerCase();
  const bySlug = slug ? sources.filter((s) => s.slug.toLowerCase() === slug) : [];
  return bySlug.length ? { sources: bySlug, by: 'page-link' } : null;
}

// ---------------------------------------------------------------- designs

function legacyCard(s: CardSourceInput): LegacyCard {
  return {
    recipe: 'arnifi-light', photoRef: s.photoAssetId, title: s.title, kicker: s.kicker, focus: s.focus, stack: s.stack,
    boost: s.boost, layout: s.layout, suffix: s.suffix || undefined,
  };
}

/** The card exactly as it went live: the comparison with the live image proves the source is right. */
export function liveDesign(s: CardSourceInput): Design {
  return designFromLegacy(legacyCard(s));
}

/**
 * The same card with the new name. Photo, crop, gradient, depth boost, logo, key line, font stack and
 * text position stay; the heading's size follows the template's ladder for the new length (the old
 * card's measured size, no-wrap and suffix fitted the old words only).
 */
export function renamedDesign(s: CardSourceInput, title: string, ref: string): Design {
  const { h1_px: _size, nowrap: _nowrap, suffix_em: _suffix, ...position } = s.layout ?? {};
  return designFromLegacy({
    ...legacyCard(s), title, layout: position, suffix: undefined,
    headlineProvenance: { kind: 'imported', original: title, ref },
    kickerProvenance: { kind: 'imported', original: s.kicker, ref: `key line of the live card (${s.file})` },
  });
}

export function rebuildInfo(patch: Partial<RebuildInfo> & Pick<RebuildInfo, 'status' | 'note'>): RebuildInfo {
  return {
    liveImageUrl: null, liveAssetId: null, sourceId: null, sourceFile: null, matchedBy: null, verifyMean: null, oldTitle: null,
    checkedAt: nowIso(), ...patch,
  };
}

// ---------------------------------------------------------------- the source library

export async function upsertCardSources(ctx: Ctx, records: CardSourceInput[]) {
  const t = nowIso();
  const docs: CardSource[] = records.map((r) => ({ ...r, workspaceId: ctx.ws, importedAt: t }));
  for (let i = 0; i < docs.length; i += 450) await ctx.db.commit(docs.slice(i, i + 450).map((d) => ({ kind: 'set' as const, path: P.cardSource(d.id), data: d })));
  return { saved: docs.length };
}

export async function listCardSources(ctx: Ctx): Promise<CardSource[]> {
  return ctx.db.query<CardSource>(P.cardSources, { limit: 5000 });
}

export async function cardSourceSummary(ctx: Ctx) {
  const all = await listCardSources(ctx);
  const pages: Record<string, number> = {};
  for (const s of all) pages[s.page] = (pages[s.page] ?? 0) + 1;
  return { count: all.length, photos: new Set(all.map((s) => s.photoSha)).size, pages, sources: all.map((s) => ({ id: s.id, photoSha: s.photoSha, photoAssetId: s.photoAssetId })) };
}
