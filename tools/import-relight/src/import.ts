/**
 * Step 1 of "keep the current image, change the name": bring the relight run's cards into the studio,
 * once. relight.py (`~/Desktop/files/new images/_system`) rebuilt every live card from its clean photo
 * and wrote down how (sources.json per page: photo, crop, key line, font stack, text position, depth
 * boost). Each clean photo is uploaded to the global library (once, by content) and each record is
 * saved as a card source; a sheet project then finds the source behind each page's live image.
 *
 *   npm run import:relight                                   # local app at http://localhost:5173
 *   npm run import:relight -- --url https://studio.example   # another deployment
 *   npm run import:relight -- --dir "<relight _system folder>" --dry-run
 *
 * Safe to run again: records keep their ids, photos already stored are not uploaded twice.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { imageKey } from '@acs/firestore';
import type { CardSourceInput } from '@acs/types';

const args = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args.splice(i, 2)[1] : d; };
const flag = (k: string) => { const i = args.indexOf(`--${k}`); if (i >= 0) args.splice(i, 1); return i >= 0; };
const URL_BASE = (opt('url', 'http://localhost:5173') as string).replace(/\/$/, '');
const DIR = opt('dir', join(homedir(), 'Desktop', 'files', 'new images', '_system')) as string;
const DRY = flag('dry-run');
const H = { 'x-acs': '1' };
const MAX_BYTES = 25 * 1024 * 1024;

interface RelightRecord {
  id?: number; slug?: string; name?: string; title?: string; kicker?: string; focus?: string; stack?: string; boost?: boolean;
  layout?: Record<string, unknown>; suffix?: string; photo: string; file: string; folder?: string;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`${URL_BASE}/api${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  const text = await r.text();
  let j: unknown = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }
  if (!r.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${(j as { error?: string } | null)?.error ?? `${r.status} ${text.slice(0, 200)}`}`);
  return j as T;
}

function pagesOf(dir: string) {
  const out: { page: string; file: string }[] = [];
  if (existsSync(join(dir, 'sources.json'))) out.push({ page: 'uae', file: join(dir, 'sources.json') });
  const pages = join(dir, 'pages');
  if (existsSync(pages)) {
    for (const p of readdirSync(pages).sort()) {
      const f = join(pages, p, 'sources.json');   // sources-wide.json is the rejected 2:1 format: not live
      if (statSync(join(pages, p)).isDirectory() && existsSync(f)) out.push({ page: p, file: f });
    }
  }
  return out;
}

const sha = (b: Buffer | string, algo = 'sha256') => createHash(algo).update(b).digest('hex');
const MIME: Record<string, string> = { '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.avif': 'image/avif', '.gif': 'image/gif' };

async function main() {
  const files = pagesOf(DIR);
  if (!files.length) throw new Error(`No sources.json under ${DIR}. Pass --dir with the relight _system folder.`);
  const records: { page: string; r: RelightRecord }[] = [];
  for (const f of files) for (const r of JSON.parse(readFileSync(f.file, 'utf8')) as RelightRecord[]) records.push({ page: f.page, r });
  console.log(`${records.length} cards in ${files.length} pages (${DIR})`);

  // clean photos by content: one upload per photo, however many cards use it
  const photos = new Map<string, { path: string; sha: string; bytes: number }>();
  const skipped: string[] = [];
  for (const { r } of records) {
    if (photos.has(r.photo)) continue;
    if (!r.photo || !existsSync(r.photo)) { skipped.push(`${r.file}: clean photo missing (${r.photo})`); continue; }
    const buf = readFileSync(r.photo);
    if (buf.length > MAX_BYTES) { skipped.push(`${r.file}: clean photo is over 25 MB`); continue; }
    photos.set(r.photo, { path: r.photo, sha: sha(buf), bytes: buf.length });
  }
  const known = await api<{ count: number; sources: { photoSha: string; photoAssetId: string }[] }>('/card-sources');
  const assetBySha = new Map(known.sources.map((s) => [s.photoSha, s.photoAssetId]));
  const uploads = [...new Map([...photos.values()].filter((p) => !assetBySha.has(p.sha)).map((p) => [p.sha, p])).values()];
  console.log(`${photos.size} clean photos; ${uploads.length} to upload, ${photos.size - uploads.length} already stored. ${known.count} card sources known before.`);
  if (DRY) { skipped.forEach((s) => console.log(`  skipped ${s}`)); return; }

  let done = 0;
  const queue = [...uploads];
  async function worker() {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const fd = new FormData();
      fd.append('file', new Blob([readFileSync(p.path)], { type: MIME[extname(p.path).toLowerCase()] ?? 'application/octet-stream' }), basename(p.path));
      fd.append('purpose', 'import');
      const a = await api<{ id: string }>('/assets', { method: 'POST', body: fd });
      assetBySha.set(p.sha, a.id);
      if (++done % 25 === 0 || done === uploads.length) console.log(`  uploaded ${done} of ${uploads.length}`);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);

  const inputs: CardSourceInput[] = [];
  for (const { page, r } of records) {
    const p = photos.get(r.photo);
    const assetId = p && assetBySha.get(p.sha);
    if (!p || !assetId) continue;
    const L = r.layout ?? {};
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    inputs.push({
      id: `src_${sha(`${page}:${r.id ?? ''}:${r.file}`, 'sha1').slice(0, 20)}`, origin: 'relight', page, folder: r.folder ?? '', file: r.file,
      key: imageKey(r.file), slug: r.slug ?? '', productId: typeof r.id === 'number' ? r.id : null,
      title: (r.title ?? r.name ?? '').slice(0, 500), kicker: (r.kicker ?? '').slice(0, 300), focus: r.focus || 'center 42%',
      stack: r.stack === 'legacy' ? 'legacy' : 'studio', boost: !!r.boost,
      layout: { h1_px: num(L.h1_px), bottom: num(L.bottom), kicker_gap: num(L.kicker_gap), nowrap: L.nowrap === true ? true : undefined, suffix_em: num(L.suffix_em) },
      suffix: r.suffix ?? '', photoAssetId: assetId, photoSha: p.sha, photoName: basename(r.photo),
    });
  }
  for (let i = 0; i < inputs.length; i += 100) await api('/card-sources', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ records: inputs.slice(i, i + 100) }) });
  const after = await api<{ count: number; pages: Record<string, number> }>('/card-sources');
  console.log(`Saved ${inputs.length} card sources. The studio now knows ${after.count}: ${Object.entries(after.pages).map(([k, v]) => `${k} ${v}`).join(', ')}.`);
  if (skipped.length) { console.log(`Skipped ${skipped.length}:`); skipped.forEach((s) => console.log(`  ${s}`)); }
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
