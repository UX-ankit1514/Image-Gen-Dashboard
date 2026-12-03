/**
 * "Keep the current image, change the name": a sheet row's page is opened, the image it shows is
 * found, and when that image is a card an earlier run made (the relight run in `new images/_system`),
 * the card is rebuilt from the clean photo it was made from with only the heading changed.
 *
 * A card source is one of those earlier cards: the clean photo (a global asset) plus everything the
 * run recorded to draw it (key line, crop, font stack, text position, depth boost). They are imported
 * once with `npm run import:relight`.
 */
import { z } from 'zod';
import type { Iso } from './domain';

export const CardSourceLayout = z.object({
  h1_px: z.number().min(8).max(200).optional(),
  bottom: z.number().min(0).max(1000).optional(),
  kicker_gap: z.number().min(0).max(200).optional(),
  nowrap: z.boolean().optional(),
  suffix_em: z.number().min(0.1).max(2).optional(),
}).strip();

export const CardSourceInput = z.object({
  /** Stable across imports: the same record imported again updates the same document. */
  id: z.string().regex(/^src_[a-z0-9]{8,40}$/),
  origin: z.literal('relight'),
  /** relight.py's page key (uae, liquidation, funds, …) and the jurisdiction folder it wrote into. */
  page: z.string().max(60),
  folder: z.string().max(200).default(''),
  /** The card's file as the run wrote it ("19_difc-category-4-license.jpg"); the site keeps this name. */
  file: z.string().min(1).max(300),
  /** `file` reduced to what survives the site's renaming: lower case, `_` for anything else, no extension. */
  key: z.string().min(1).max(300),
  slug: z.string().max(300).default(''),
  productId: z.number().int().nullable().default(null),
  /** The heading and key line on the card as it went live. */
  title: z.string().max(500),
  kicker: z.string().max(300).default(''),
  focus: z.string().max(40).default('center 42%'),
  stack: z.enum(['studio', 'legacy']).default('studio'),
  boost: z.boolean().default(false),
  layout: CardSourceLayout.default({}),
  suffix: z.string().max(200).default(''),
  photoAssetId: z.string().min(1).max(64),
  photoSha: z.string().regex(/^[0-9a-f]{64}$/),
  photoName: z.string().max(300).default(''),
});
export type CardSourceInput = z.infer<typeof CardSourceInput>;

export const UpsertCardSourcesBody = z.object({ records: z.array(CardSourceInput).min(1).max(100) });

export interface CardSource extends CardSourceInput {
  workspaceId: string;
  importedAt: Iso;
}

/**
 * What happened when a card was rebuilt from its page's live image:
 *   rebuilt         the live image is an earlier card; rebuilt from its clean photo with the new name
 *   unchanged       the sheet gives the same name as now (normally skipped before import)
 *   no_clean_photo  the live image has the old name in it and no clean photo is known (AI erase, later)
 *   mismatch        a record was found, but rebuilding it does not reproduce the live image
 *   no_live_image   the page could not be read, or it has no image
 */
export type RebuildStatus = 'pending' | 'rebuilt' | 'no_clean_photo' | 'mismatch' | 'no_live_image';

export interface RebuildInfo {
  status: RebuildStatus;
  /** The image the page showed when it was read. */
  liveImageUrl: string | null;
  /** That image, stored as a reference so the review shows live and new side by side. */
  liveAssetId: string | null;
  sourceId: string | null;
  sourceFile: string | null;
  /** How the source was found: the live image's file name (best), or only the page link. */
  matchedBy: 'live-image' | 'page-link' | null;
  /** The old card rebuilt from the source vs the live image, mean difference per channel (0–255),
   *  compared at thumbnail size (see REBUILD_EXACT). */
  verifyMean: number | null;
  /** The heading the live card had, from the source record. */
  oldTitle: string | null;
  note: string;
  checkedAt: Iso;
}

/**
 * The comparison runs at thumbnail size (320 × 200): the site re-compresses uploads, which on a detailed
 * photo adds 2–3/255 of noise at full size, while a different photo, crop or text still shows small.
 * Calibrated on five live cards (Stage 1 sheet, rows 2–6): the right source 0.74–0.98; the same card
 * with other words 2.3; another card's photo 40.
 */
export const VERIFY_SIZE = { width: 320, height: 200 } as const;
/** At or below this the rebuild reproduces the live card. */
export const REBUILD_EXACT = 1.5;
/** Above this the record doesn't describe the live card: something else replaced it. */
export const REBUILD_MISMATCH = 6;

export const SheetMode = z.enum(['ai', 'rebuild']);
export type SheetMode = z.infer<typeof SheetMode>;
