/**
 * Arnifi page data in TypeScript: the image a product or service page shows, read from the page's
 * Next.js React-Flight payload (`self.__next_f.push([1,"…"])`), the same source the legacy pipeline
 * reads (python/legacy_pipeline/flight.py), never the Emotion class names that change every build.
 *
 * One thing the legacy reader misses: a product page does not inline its banner. The record says
 * `"SliderImages":"$69"`, a reference to row 0x69 of the payload, which holds
 * `{"data":[{"attributes":{"url":…}}]}`. References are followed here, so product pages yield their
 * image instead of nothing.
 */

const PUSH = /self\.__next_f\.push\(\[1,(".*?")\]\)<\/script>/gs;

/** The decoded payload: every pushed chunk, joined. */
export function flightPayload(html: string): string {
  let out = '';
  for (const m of html.matchAll(PUSH)) {
    try {
      out += JSON.parse(m[1]) as string;
    } catch { /* a chunk that isn't a plain string literal */ }
  }
  return out;
}

/** A JSON value at `start` (object, array or string), or undefined. */
function readJson(buf: string, start: number): unknown {
  const c = buf[start];
  if (c === '{' || c === '[') {
    // count every brace and bracket so a nested array in an object (or the reverse) can't end it early
    let depth = 0;
    let inStr = false;
    for (let i = start; i < buf.length; i++) {
      const ch = buf[i];
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') {
        depth--;
        if (depth === 0) {
          try { return JSON.parse(buf.slice(start, i + 1)); } catch { return undefined; }
        }
      }
    }
    return undefined;
  }
  if (c === '"') {
    for (let i = start + 1; i < buf.length; i++) {
      if (buf[i] === '\\') { i++; continue; }
      if (buf[i] === '"') {
        try { return JSON.parse(buf.slice(start, i + 1)); } catch { return undefined; }
      }
    }
  }
  return undefined;
}
/** Every object written as `"<key>":{…}`, decoded (flight.objects). */
export function flightObjects(buf: string, key: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const re = new RegExp(`"${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}":\\s*\\{`, 'g');
  for (const m of buf.matchAll(re)) {
    const start = m.index! + m[0].length - 1;
    const v = readJson(buf, start);
    if (v && typeof v === 'object' && !Array.isArray(v)) out.push(v as Record<string, unknown>);
  }
  return out;
}

/** Payload rows by id: "69:{…}\n" → rows.get('69') reads the value on demand. */
export function flightRows(buf: string) {
  const starts = new Map<string, number>();
  for (const m of buf.matchAll(/(?:^|\n)([0-9a-f]{1,8}):(?=[[{"])/g)) {
    if (!starts.has(m[1])) starts.set(m[1], m.index! + m[0].length);
  }
  const cache = new Map<string, unknown>();
  return {
    get(id: string): unknown {
      if (cache.has(id)) return cache.get(id);
      const at = starts.get(id);
      const v = at === undefined ? undefined : readJson(buf, at);
      cache.set(id, v);
      return v;
    },
  };
}
export type FlightRows = ReturnType<typeof flightRows>;

/** "$69" (or "$69:data:0") → the referenced value; anything else as it is. */
export function deref(v: unknown, rows: FlightRows, depth = 0): unknown {
  if (typeof v !== 'string' || depth > 6) return v;
  const m = v.match(/^\$([0-9a-f]+)((?::[^:]+)*)$/);
  if (!m) return v;
  let cur = rows.get(m[1]);
  for (const k of m[2].split(':').filter(Boolean)) {
    cur = deref(cur, rows, depth + 1);
    cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[k] : undefined;
  }
  return deref(cur, rows, depth + 1);
}

const IMAGE_URL = /^https?:\/\/\S+?\.(?:jpe?g|png|webp|avif|gif)(?:\?\S*)?$/i;

/** The first image address inside a banner value (string, Strapi media object, list, or a reference to one).
 *  `formats` (large_/medium_/small_ copies) is skipped: the original upload is the image. */
export function firstImageUrl(v: unknown, rows: FlightRows, depth = 0): string | null {
  if (depth > 8) return null;
  v = deref(v, rows);
  if (typeof v === 'string') return IMAGE_URL.test(v) ? v : null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const u = firstImageUrl(x, rows, depth + 1);
      if (u) return u;
    }
    return null;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.url === 'string' && IMAGE_URL.test(o.url)) return o.url;
    for (const [k, x] of Object.entries(o)) {
      if (k === 'formats') continue;
      const u = firstImageUrl(x, rows, depth + 1);
      if (u) return u;
    }
  }
  return null;
}

export interface ArnifiPage { kind: 'product' | 'service'; slug: string }

/** A product or service detail page on arnifi.com (detect.detect), or null for listings and others. */
export function arnifiDetail(raw: string): ArnifiPage | null {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return null;
  }
  if (!/(^|\.)arnifi\.com$/i.test(u.hostname)) return null;
  const parts = u.pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  if (parts[0] === 'product-details' && parts.length >= 2) return { kind: 'product', slug: parts[parts.length - 1] };
  if (parts[0] === 'services' && parts.length >= 3) return { kind: 'service', slug: parts[2] };
  return null;
}

const squash = (t: unknown) => (typeof t === 'string' ? t.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().toLowerCase() : '');

/**
 * The image a detail page shows for its own product or service (the listing card and the page hero).
 *   service: the record with the page's slug carries `banner` (a URL or a media object).
 *   product: detail pages don't inline the product record; the page has one `"productBanner":"$68"`
 *            whose row holds `{heading, SliderImages:"$69"}`. When a page has several (related
 *            products), the one whose heading is the page's <h1> wins.
 */
export function liveImageOf(html: string, page: ArnifiPage): string | null {
  const buf = flightPayload(html);
  if (!buf) return null;
  const rows = flightRows(buf);
  for (const o of flightObjects(buf, page.kind)) {
    if (o.slug !== page.slug) continue;
    const banner = page.kind === 'product' ? o.productBanner : o.banner ?? o.image ?? o.thumbnail;
    const url = firstImageUrl(banner, rows);
    if (url) return url;
  }
  if (page.kind !== 'product') return null;
  const banners: unknown[] = [
    ...[...buf.matchAll(/"productBanner":"(\$[0-9a-f]+)"/g)].map((m) => deref(m[1], rows)),
    ...flightObjects(buf, 'productBanner'),
  ];
  const h1 = squash(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]);
  const found = banners.map((b) => {
    const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
    return { heading: squash(o.heading), url: firstImageUrl(o.SliderImages ?? b, rows) };
  }).filter((x): x is { heading: string; url: string } => !!x.url);
  return (found.find((x) => h1 && x.heading === h1) ?? found[0])?.url ?? null;
}
