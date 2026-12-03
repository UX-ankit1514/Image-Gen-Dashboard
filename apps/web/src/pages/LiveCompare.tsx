/**
 * Live vs new ("keep the current image, change the name"): for every row, the image its page shows
 * today next to the card rebuilt with the new name, with what was found and how sure the match is.
 * Cards arrive as the studio reads their pages; the screen follows along until every row is done.
 */
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Download, ExternalLink, Loader2 } from 'lucide-react';
import { REBUILD_EXACT, type RebuildInfo } from '@acs/types';
import { api } from '../lib/api';
import { plural } from '../lib/format';
import { useCards, useJobs, useProject } from '../lib/queries';
import type { AssetX, CardX } from '../lib/types';
import { Badge, Button, cx, Empty, Segmented, Spinner } from '../ui';
import { Thumb } from '../components/Thumb';

type Group = 'rebuilt' | 'check' | 'erase' | 'missing' | 'pending';

function groupOf(r: RebuildInfo | null | undefined): Group {
  if (!r || r.status === 'pending') return 'pending';
  if (r.status === 'rebuilt') return r.verifyMean !== null && r.verifyMean <= REBUILD_EXACT ? 'rebuilt' : 'check';
  if (r.status === 'no_clean_photo' || r.status === 'mismatch') return 'erase';
  return 'missing';
}

const GROUP: Record<Group, { label: string; tone: 'ok' | 'warn' | 'err' | 'neutral' }> = {
  rebuilt: { label: 'Rebuilt · matches live', tone: 'ok' },
  check: { label: 'Rebuilt · check it', tone: 'warn' },
  erase: { label: 'Needs AI erase-and-retype', tone: 'warn' },
  missing: { label: 'No live image', tone: 'err' },
  pending: { label: 'Reading the page…', tone: 'neutral' },
};

const FILTER: Record<Group, string> = { rebuilt: 'Matching', check: 'Check', erase: 'AI erase', missing: 'No image', pending: 'Reading' };

export function LiveComparePage() {
  const { pid = '' } = useParams();
  const navigate = useNavigate();
  const { data: proj } = useProject(pid);
  const { data: jobs } = useJobs(pid);
  const working = !!jobs?.jobs.some((j) => ['sheet.rebuild', 'render'].includes(j.type) && ['queued', 'running'].includes(j.status));
  const { data: cards, isLoading } = useCards(pid, true);
  const list = useMemo(() => (cards ?? []).filter((c) => c.status !== 'archived').sort((a, b) => a.order - b.order), [cards]);
  const pending = list.some((c) => groupOf(c.rebuild) === 'pending') || working;

  // the live images were kept as references; their previews arrive once each is processed
  const liveIds = useMemo(() => list.map((c) => c.rebuild?.liveAssetId).filter((x): x is string => !!x), [list]);
  const { data: live } = useQuery({
    queryKey: ['live-assets', pid, liveIds.join(',')],
    enabled: liveIds.length > 0,
    queryFn: async () => {
      const out: AssetX[] = [];
      for (let i = 0; i < liveIds.length; i += 200) out.push(...await api.post<AssetX[]>('/assets/resolve', { ids: liveIds.slice(i, i + 200) }));
      return out;
    },
    refetchInterval: (q) => (q.state.data?.some((a) => a.status === 'pending') ? 2000 : false),
  });
  const liveById = useMemo(() => new Map((live ?? []).map((a) => [a.id, a])), [live]);

  const counts = useMemo(() => {
    const c: Record<Group, number> = { rebuilt: 0, check: 0, erase: 0, missing: 0, pending: 0 };
    for (const x of list) c[groupOf(x.rebuild)]++;
    return c;
  }, [list]);
  const [filter, setFilter] = useState<'all' | Group>('all');
  const shown = filter === 'all' ? list : list.filter((c) => groupOf(c.rebuild) === filter);
  const ready = list.filter((c) => c.rebuild?.status === 'rebuilt');

  if (proj && proj.project.sheetMode !== 'rebuild') {
    return <Empty icon={<AlertTriangle className="size-7" />} title="This project makes new photos" action={<Link to={`/p/${pid}`}><Button>Open the project</Button></Link>}>Live vs new is for projects that keep each page’s image and change its name.</Empty>;
  }

  return (
    <div className="mx-auto max-w-[1280px] px-8 pb-24">
      <div className="pt-6">
        <Link to={`/p/${pid}`} className="inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-ink"><ArrowLeft className="size-3.5" /> {proj?.project.name ?? 'Project'}</Link>
      </div>
      <header className="flex items-end justify-between gap-4 pt-2 pb-4">
        <div className="min-w-0">
          <h1 className="text-[24px] font-semibold tracking-tight">Live vs new</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted" data-testid="live-counts">
            <span>{plural(list.length, 'row')}</span>
            {counts.rebuilt ? <span className="text-ok">{counts.rebuilt} rebuilt and matching live</span> : null}
            {counts.check ? <span className="text-warn">{counts.check} rebuilt, check</span> : null}
            {counts.erase ? <span className="text-warn">{counts.erase} need AI erase-and-retype</span> : null}
            {counts.missing ? <span className="text-err">{counts.missing} without a live image</span> : null}
            {pending ? <span className="inline-flex items-center gap-1"><Loader2 className="size-3 animate-spin" />{counts.pending ? `reading ${plural(counts.pending, 'page')}` : 'rendering'}</span> : null}
          </div>
        </div>
        <Button icon={<Download className="size-3.5" />} disabled={!ready.length} onClick={() => navigate(`/p/${pid}/export?cards=${ready.map((c) => c.id).join(',')}`)}>
          Export {ready.length ? plural(ready.length, 'rebuilt card') : ''}
        </Button>
      </header>

      {list.length > 1 ? (
        <Segmented size="sm" className="mb-4 whitespace-nowrap" value={filter} onChange={(v) => setFilter(v)} options={[
          { value: 'all', label: `All ${list.length}` },
          ...(['rebuilt', 'check', 'erase', 'missing', 'pending'] as Group[]).filter((g) => counts[g]).map((g) => ({ value: g, label: `${FILTER[g]} ${counts[g]}` })),
        ]} />
      ) : null}

      {isLoading ? <div className="py-20 text-center"><Spinner className="mx-auto" /></div> : !list.length ? (
        <Empty title="No cards yet">The rows are still being imported.</Empty>
      ) : (
        <div className="flex flex-col gap-4" data-testid="live-rows">
          {shown.map((c) => <Row key={c.id} pid={pid} c={c} live={c.rebuild?.liveAssetId ? liveById.get(c.rebuild.liveAssetId) ?? null : null} />)}
        </div>
      )}
    </div>
  );
}

function Row({ pid, c, live }: { pid: string; c: CardX; live: AssetX | null }) {
  const r = c.rebuild;
  const g = groupOf(r);
  const liveSrc = live?.previewUrl ?? live?.url ?? null;
  const newSrc = r?.status === 'rebuilt' ? c.previewUrl ?? c.thumbUrl : null;
  return (
    <div className="rounded-xl border border-line bg-panel p-3" data-testid={`live-row-${c.id}`}>
      <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        {c.sheetRow ? <span className="text-[12px] text-faint tabular-nums">Row {c.sheetRow.row}</span> : null}
        <span className="min-w-0 truncate text-[14px] font-semibold" title={c.name}>{c.name}</span>
        <Badge tone={GROUP[g].tone}>{g === 'pending' ? <Loader2 className="size-3 animate-spin" /> : null}{GROUP[g].label}</Badge>
        <span className="flex-1" />
        {r?.liveImageUrl ? <a href={r.liveImageUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink">Live file <ExternalLink className="size-3" /></a> : null}
        <Link to={`/p/${pid}/c/${c.id}`} className="text-[12px] font-medium text-ink hover:underline">Open card</Link>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <figure className="min-w-0">
          <Thumb src={liveSrc} aspect={1.6} pending={!!r?.liveAssetId && !liveSrc} alt={`Live image of ${c.name}`} className="rounded-lg" />
          <figcaption className="mt-1.5 truncate text-[12px] text-muted">Live on arnifi.com{r?.oldTitle ? <> · “{r.oldTitle}”</> : null}</figcaption>
        </figure>
        <figure className="min-w-0">
          <Thumb src={newSrc} aspect={1.6} pending={g === 'pending' || (r?.status === 'rebuilt' && !newSrc)} alt={`New image of ${c.name}`} className="rounded-lg" />
          <figcaption className="mt-1.5 truncate text-[12px] text-muted">New · “{c.name}”</figcaption>
        </figure>
      </div>
      {r && r.status !== 'pending' ? (
        <p className={cx('mt-2 text-[12.5px] leading-relaxed', g === 'rebuilt' ? 'text-muted' : g === 'missing' ? 'text-err' : 'text-[#7a4f10]')}>{r.note}</p>
      ) : null}
    </div>
  );
}
