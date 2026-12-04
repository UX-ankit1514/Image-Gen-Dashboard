/** The API client. Errors arrive as sentences (PRD §81) and surface as ApiError.message. */
import { QueryClient } from '@tanstack/react-query';

export class ApiError extends Error {
  constructor(message: string, public status: number, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

/**
 * The studio's database has used up its free daily allowance (code `db_limit`): every request fails
 * until it resets. Reads wait a minute before asking the server again instead of every poll asking
 * every few seconds, and the message says when it comes back in this computer's time.
 */
let dbLimit: { error: ApiError; until: number } | null = null;
const DB_LIMIT_PAUSE_MS = 60_000;

function dbLimitError(status: number, d: Record<string, unknown>) {
  const at = typeof d.resetAt === 'string' ? new Date(d.resetAt) : null;
  const when = at && !Number.isNaN(at.getTime()) ? at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
  const message = when
    ? `The studio's database has used up today's free allowance, so nothing can load right now. It comes back at ${when}.`
    : String(d.error);
  return new ApiError(message, status, d);
}

async function request<T>(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<T> {
  if (dbLimit && Date.now() < dbLimit.until && method === 'GET') throw dbLimit.error;
  const isForm = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'x-acs': '1', ...(body && !isForm ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      ...init,
    });
  } catch {
    throw new ApiError("Can't reach Creative Studio. Check your connection.", 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = (data ?? {}) as Record<string, unknown>;
    if (d.code === 'db_limit') {
      const error = dbLimitError(res.status, d);
      dbLimit = { error, until: Date.now() + DB_LIMIT_PAUSE_MS };
      throw error;
    }
    throw new ApiError(typeof d.error === 'string' ? d.error : 'Something went wrong. Try again.', res.status, d);
  }
  dbLimit = null;
  return data as T;
}

export const api = {
  get: <T,>(p: string) => request<T>('GET', p),
  post: <T,>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  put: <T,>(p: string, b?: unknown) => request<T>('PUT', p, b ?? {}),
  patch: <T,>(p: string, b?: unknown) => request<T>('PATCH', p, b ?? {}),
  del: <T,>(p: string) => request<T>('DELETE', p),
  upload: <T,>(p: string, file: File | Blob, fields: Record<string, string> = {}) => {
    const fd = new FormData();
    fd.append('file', file, (file as File).name || 'pasted.png');
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    return request<T>('POST', p, fd);
  },
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: (n, e) => !(e instanceof ApiError && (e.status < 500 || e.data.code === 'not_configured' || e.data.code === 'db_limit')) && n < 2 },
  },
});
