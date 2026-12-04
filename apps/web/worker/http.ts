/** Request plumbing: validation, errors as sentences (PRD §81), CSRF + rate limiting (PRD §78). */
import type { Context, MiddlewareHandler } from 'hono';
import type { z } from 'zod';
import { FirestoreError } from '@acs/firestore';
import { AppError, DB_LIMIT_MESSAGE, dbLimitResetsAt, friendly, invalid } from '@acs/shared';
import type { Env } from './env';

export type HonoEnv = { Bindings: Env };
export type C = Context<HonoEnv>;

export async function body<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw invalid('The request body is not valid JSON.');
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const first = r.error.issues[0];
    throw invalid(`Check ${first?.path.join('.') || 'the form'}: ${first?.message ?? 'invalid value'}.`, JSON.stringify(r.error.issues).slice(0, 2000));
  }
  return r.data;
}

export function onError(err: Error, c: C) {
  if (err instanceof AppError) {
    if (err.detail) console.warn(err.code, err.detail);
    return c.json({ error: err.userMessage, code: err.code }, err.status as 400);
  }
  if (err instanceof FirestoreError && err.status === 404) return c.json({ error: "We couldn't find that." }, 404);
  // the database's free daily allowance is used up: say so, and when it comes back (the page shows it in local time)
  if (err instanceof FirestoreError && (err.status === 429 || err.code === 'RESOURCE_EXHAUSTED')) {
    console.warn('database daily limit:', err.message);
    return c.json({ error: DB_LIMIT_MESSAGE, code: 'db_limit', resetAt: dbLimitResetsAt().toISOString() }, 503);
  }
  console.error(err);
  return c.json({ error: friendly(err) }, 500);
}

/** Mutations need the SPA's header and a same-origin Origin; the companion has its own token auth. */
export const security: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const path = new URL(c.req.url).pathname;
  const companion = path.startsWith('/api/companion/');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !companion) {
    if (c.req.header('x-acs') !== '1') return c.json({ error: 'Request blocked.' }, 403);
    const origin = c.req.header('origin');
    if (origin && new URL(origin).host !== new URL(c.req.url).host) return c.json({ error: 'Request blocked.' }, 403);
  }
  const limiter = companion ? c.env.COMPANION_LIMITER : c.env.API_LIMITER;
  if (limiter && c.req.method !== 'GET') {
    const key = c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
    const { success } = await limiter.limit({ key: `${companion ? 'c' : 'a'}:${key}` });
    if (!success) return c.json({ error: 'Too many requests. Wait a moment and try again.' }, 429);
  }
  await next();
  c.header('x-content-type-options', 'nosniff');
  c.header('referrer-policy', 'same-origin');
};
