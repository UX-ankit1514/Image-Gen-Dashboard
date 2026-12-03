/**
 * Sending the mapped rows: SHEET_CHUNK rows per request, one request after another. On the server a
 * chunk is one atomic write whose ids come from the import and the row, so a chunk that failed (or
 * whose answer was lost) is simply sent again. If it still fails, the error says how far the import
 * got, and New Project offers to send the rest into the same project.
 */
import { SHEET_CHUNK, type SheetRow } from '@acs/types';
import { api, ApiError } from '../lib/api';

export interface SheetUpload {
  projectId: string;
  importId: string;
  file: string;
  sheet: string;
  rows: SheetRow[];
  /** Rows already turned into cards. */
  done: number;
}

export class SheetImportError extends Error {
  constructor(message: string, public done: number) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Worth another try: no connection, rate limited, or a server error (never a validation error). */
const retryable = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status === 429 || e.status >= 500;

export function newImportId() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return [...bytes].map((b) => '0123456789abcdefghijklmnopqrstuvwxyz'[b % 36]).join('');
}

/** Sends the rows not sent yet; resolves when every row is a card. */
export async function sendSheetRows(u: SheetUpload, onProgress: (done: number, total: number) => void) {
  let done = u.done;
  while (done < u.rows.length) {
    const rows = u.rows.slice(done, done + SHEET_CHUNK);
    for (let attempt = 1; ; attempt++) {
      try {
        await api.post(`/projects/${u.projectId}/sheet-rows`, { importId: u.importId, file: u.file, sheet: u.sheet, rows, last: done + rows.length >= u.rows.length });
        break;
      } catch (e) {
        if (attempt < 3 && retryable(e)) { await sleep(attempt * 1500); continue; }
        const made = done ? `${done} of ${u.rows.length} cards were made. ` : '';
        throw new SheetImportError(`${made}${(e as Error).message}`, done);
      }
    }
    done += rows.length;
    onProgress(done, u.rows.length);
  }
  return done;
}
