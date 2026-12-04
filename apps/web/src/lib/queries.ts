import { useQuery } from '@tanstack/react-query';
import type { Design, Scan } from '@acs/types';
import { api } from './api';
import type { AssetX, Bootstrap, CardX, ExportX, JobsView, ProjectX, ScanView } from './types';

/**
 * How often a screen asks again while something is in progress. Every poll reads documents from the
 * studio's database, and its free plan allows 50,000 reads a day (past that nothing loads until
 * midnight US Pacific time). So a poll runs at `fast` while its answer keeps changing and slows down
 * the longer it stays the same: a job waiting for a helper app that was closed, or a preview that
 * never arrives, costs a read every two minutes instead of every two seconds. Signed links are left
 * out of the comparison, they change on every request.
 */
const seen = new Map<string, { sig: string; since: number }>();
export function calm(q: { queryHash: string; state: { data?: unknown } }, fast: number) {
  const sig = JSON.stringify(q.state.data ?? null, (k, v) => (/urls?$/i.test(k) ? undefined : v));
  const last = seen.get(q.queryHash);
  if (!last || last.sig !== sig) {
    seen.set(q.queryHash, { sig, since: Date.now() });
    return fast;
  }
  const quiet = Date.now() - last.since;
  return Math.max(fast, quiet < 60_000 ? 0 : quiet < 5 * 60_000 ? 10_000 : quiet < 15 * 60_000 ? 30_000 : 120_000);
}

const working = (status: string) => ['queued', 'preparing', 'running'].includes(status);

export const useBootstrap = () => useQuery({ queryKey: ['bootstrap'], queryFn: () => api.get<Bootstrap>('/bootstrap'), staleTime: 5 * 60_000 });
export const useProjects = (archived = false) => useQuery({ queryKey: ['projects', archived], queryFn: () => api.get<ProjectX[]>(`/projects${archived ? '?archived=1' : ''}`) });
export const useProject = (pid: string) => useQuery({ queryKey: ['project', pid], queryFn: () => api.get<{ project: ProjectX; base: Design; recipe: { id: string; name: string } | null }>(`/projects/${pid}`) });

/** Cards poll while something is rendering (or while `live` says the cards are still arriving), so
 *  thumbnails appear without a refresh. Each poll reads every card of the project. */
export const useCards = (pid: string, live: boolean | ((cards: CardX[]) => boolean) = false) =>
  useQuery({
    queryKey: ['cards', pid],
    queryFn: () => api.get<CardX[]>(`/projects/${pid}/cards`),
    refetchInterval: (q) => ((typeof live === 'function' ? !!q.state.data && live(q.state.data) : live) ? calm(q, 3000) : false),
  });

/** Unfinished jobs and recent failures: quick while something runs, once a minute otherwise (new work
 *  started from this browser refreshes it straight away), and again on coming back to the tab. */
export const useJobs = (pid: string) =>
  useQuery({
    queryKey: ['jobs', pid],
    queryFn: () => api.get<JobsView>(`/projects/${pid}/jobs`),
    refetchInterval: (q) => calm(q, q.state.data?.jobs.some((j) => working(j.status)) ? 4000 : 60_000),
    refetchOnWindowFocus: true,
  });

export const useScans = (pid: string) => useQuery({ queryKey: ['scans', pid], queryFn: () => api.get<Scan[]>(`/projects/${pid}/scans`) });

export const useScan = (sid: string | null | undefined) =>
  useQuery({
    queryKey: ['scan', sid],
    enabled: !!sid,
    queryFn: () => api.get<ScanView>(`/scans/${sid}`),
    refetchInterval: (q) => {
      const d = q.state.data;
      if (!d) return 2000;
      const scanning = !['done', 'failed'].includes(d.scan.status);
      const ingesting = d.ingest && d.ingest.completed + d.ingest.failed < d.ingest.total;
      return scanning || ingesting ? calm(q, 2000) : false;
    },
  });

export const useProjectAssets = (pid: string | null) =>
  useQuery({ queryKey: ['assets', pid ?? 'global'], queryFn: () => api.get<AssetX[]>(pid ? `/projects/${pid}/assets` : '/assets'),
    refetchInterval: (q) => (q.state.data?.some((a) => a.status === 'pending') ? calm(q, 3000) : false) });

export const useExports = (pid?: string) =>
  useQuery({ queryKey: ['exports', pid ?? 'all'], queryFn: () => api.get<ExportX[]>(`/exports${pid ? `?projectId=${pid}` : ''}`),
    refetchInterval: (q) => (q.state.data?.some((e) => ['queued', 'running'].includes(e.status)) ? calm(q, 3000) : false) });
