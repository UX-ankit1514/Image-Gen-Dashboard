/**
 * New Project → "Import from sheet": choose an Excel or CSV file, check how its columns map to the
 * card, and see which rows become cards before anything is created. Columns are matched by their
 * header names; every match can be changed or set to Ignore. Only the heading is required.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronDown, FileSpreadsheet } from 'lucide-react';
import { MAX_GENERATE_CARDS, MAX_SHEET_ROWS, type SheetMode, type SheetRow } from '@acs/types';
import { api } from '../lib/api';
import { plural } from '../lib/format';
import { Badge, Button, Checkbox, cx, Field, Input, Segmented, Select, Spinner } from '../ui';
import {
  assign, autoMap, buildRows, columnsOf, detectHeaderRow, FIELDS, oneLine,
  type Column, type Mapping, type SheetBook, type Target,
} from './mapping';
import { readSheetFile, SHEET_ACCEPT } from './read';

/** What New Project needs to create the cards. */
export interface SheetPlan {
  file: string;
  sheet: string;
  rows: SheetRow[];
  /** The sheet has a file name column: exports are named after it. */
  hasFileColumn: boolean;
  hasKeyLine: boolean;
  /** "ai": new photos per row; "rebuild": each row's page image, rebuilt with the new name. */
  mode: SheetMode;
}

const TARGETS: { value: Target; label: string }[] = [{ value: 'ignore', label: 'Ignore' }, ...FIELDS.map((f) => ({ value: f.id as Target, label: f.label }))];
const fmt = (n: number) => n.toLocaleString('en');
/** Same name, ignoring case and spacing: a rename sheet's row that keeps its name. */
const sameName = (r: SheetRow) => !!r.currentName && r.currentName.replace(/\s+/g, ' ').trim().toLowerCase() === r.heading.replace(/\s+/g, ' ').trim().toLowerCase();

export function SheetImport({ onPlan, firstLineOn, onShowFirstLine }: { onPlan: (p: SheetPlan | null) => void; firstLineOn: boolean; onShowFirstLine: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [book, setBook] = useState<SheetBook | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  // a header row and a mapping belong to the table / columns they were chosen for: a new sheet starts over
  const [header, setHeader] = useState<{ for: unknown; choice: number | 'none' } | null>(null);
  const [mapState, setMapState] = useState<{ for: Column[]; mapping: Mapping } | null>(null);
  const [open, setOpen] = useState<'skipped' | 'notes' | null>(null);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setReading(file.name);
    try {
      const b = await readSheetFile(file);
      if (!b.sheets.some((s) => s.rows.length)) throw new Error('This file has no rows.');
      setBook(b);
      // the first sheet, unless it is empty (a cover sheet): then the first one with rows
      setSheetIdx(Math.max(0, b.sheets.findIndex((s) => s.rows.some((r) => r.cells.some((c) => c.trim())))));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReading(null);
      if (input.current) input.current.value = '';
    }
  };

  const table = book?.sheets[sheetIdx] ?? null;
  const detected = useMemo(() => (table ? detectHeaderRow(table.rows) : null), [table]);
  const choice = header?.for === table ? header.choice : detected ?? 'none';
  const headerIndex = choice === 'none' ? null : choice;
  const cols = useMemo(() => (table ? columnsOf(table.rows, headerIndex) : []), [table, headerIndex]);
  const mapping = useMemo(() => (mapState?.for === cols ? mapState.mapping : autoMap(cols)), [mapState, cols]);
  const plan = useMemo(() => (table ? buildRows(table.rows, headerIndex, mapping) : null), [table, headerIndex, mapping]);
  const hasHeading = mapping.includes('heading');

  // what happens to each row: its page's current image rebuilt with the new name (needs the page link and
  // the earlier cards' clean photos), or a new AI photo. Rebuilding is the default when both are there.
  const sources = useQuery({ queryKey: ['card-sources'], queryFn: () => api.get<{ count: number }>('/card-sources'), staleTime: 60_000 });
  const known = sources.data?.count ?? 0;
  const hasUrl = mapping.includes('url');
  const [modeChoice, setModeChoice] = useState<SheetMode | null>(null);
  const mode: SheetMode = hasUrl && (modeChoice ?? (known > 0 ? 'rebuild' : 'ai')) === 'rebuild' ? 'rebuild' : 'ai';
  // a rename sheet: rows whose new name is the name they have now need no new image
  const hasCurrent = mapping.includes('currentName');
  const [keepSame, setKeepSame] = useState(false);
  const unchanged = useMemo(() => (plan && hasCurrent ? plan.rows.filter(sameName) : []), [plan, hasCurrent]);
  const skipSame = mode === 'rebuild' && !keepSame && unchanged.length > 0;
  const candidates = useMemo(() => (plan ? (skipSame ? plan.rows.filter((r) => !sameName(r)) : plan.rows) : []), [plan, skipSame]);

  // which rows become cards: all of them, or a run of sheet rows ("from row 2 to row 6") to try a few
  // first. Row numbers are the sheet's own, as shown in the preview; a new sheet starts over at all.
  const [pick, setPick] = useState<{ for: unknown; from: string; to: string } | null>(null);
  const range = useMemo(() => {
    if (!table || !pick || pick.for !== table) return null;
    const n = (s: string) => (/^\s*\d+\s*$/.test(s) ? parseInt(s, 10) : null);
    const a = n(pick.from) ?? 1;
    const b = n(pick.to) ?? Infinity;
    return { lo: Math.min(a, b), hi: Math.max(a, b) };
  }, [table, pick]);
  const inRange = (row: number) => !range || (row >= range.lo && row <= range.hi);
  const rows = useMemo(() => (range ? candidates.filter((r) => r.row >= range.lo && r.row <= range.hi) : candidates), [candidates, range]);
  const pickSome = () => {
    if (!candidates.length) return;
    setPick({ for: table, from: String(candidates[0].row), to: String(candidates[Math.min(4, candidates.length - 1)].row) });
  };

  useEffect(() => {
    onPlan(book && table && hasHeading && rows.length ? {
      // the API keeps names to 200 / 120 characters (a CSV's sheet is named after its file)
      file: book.file.slice(0, 200), sheet: table.name.slice(0, 120), rows, hasFileColumn: mapping.includes('slug'), hasKeyLine: mapping.includes('subheading'), mode,
    } : null);
  }, [book, table, rows, hasHeading, mapping, mode, onPlan]);

  const setTarget = (col: number, t: Target) => setMapState({ for: cols, mapping: assign(mapping, col, t) });
  // the header row choices: the first rows with anything in them, or none (the data starts at the top)
  const headerOptions = useMemo(() => [
    ...(table?.rows ?? []).map((r, i) => ({ r, i })).filter(({ r }) => r.cells.some((c) => c.trim())).slice(0, 10)
      .map(({ r, i }) => ({ value: String(i), label: `Row ${r.row}: ${oneLine(r.cells.filter((c) => c.trim()).join(' · ')).slice(0, 48)}` })),
    { value: 'none', label: 'No header row' },
  ], [table]);

  if (!book) {
    return (
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void choose(e.dataTransfer.files[0]); }}
        onClick={() => !reading && input.current?.click()}
        className={cx('flex min-h-[120px] cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-panel p-4 text-center text-[13px] text-muted', over ? 'border-ink' : 'border-line-strong')}
        data-testid="sheet-drop"
      >
        <input ref={input} type="file" accept={SHEET_ACCEPT} className="hidden" onChange={(e) => void choose(e.target.files?.[0])} data-testid="sheet-file" />
        {reading ? <span className="flex items-center gap-2"><Spinner className="size-4" />Reading {reading}…</span> : (
          <>
            <FileSpreadsheet className="size-5 text-faint" strokeWidth={1.5} />
            <span>Drop an Excel or CSV file here, or click to choose. Each row becomes one card.</span>
            <span className="text-[11.5px] text-faint">.xlsx, .xls or .csv · read in your browser · up to {fmt(MAX_SHEET_ROWS)} rows</span>
          </>
        )}
        {error ? <span className="text-err" role="alert">{error}</span> : null}
      </div>
    );
  }

  const shown = rows.slice(0, 5);
  const runs = Math.ceil(rows.length / MAX_GENERATE_CARDS);
  const skipped = plan ? plan.skipped.filter((s) => inRange(s.row)) : [];
  const notes = plan ? plan.notes.filter((n) => inRange(n.row)) : [];
  return (
    <div className="flex flex-col gap-3" data-testid="sheet-import">
      <div className="rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="size-4 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium" title={book.file}>{book.file}</span>
          <input ref={input} type="file" accept={SHEET_ACCEPT} className="hidden" onChange={(e) => void choose(e.target.files?.[0])} data-testid="sheet-file" />
          <Button size="sm" variant="ghost" loading={!!reading} onClick={() => input.current?.click()}>Choose another file</Button>
        </div>
        <div className={cx('mt-2.5 grid gap-3', book.sheets.length > 1 ? 'grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : 'grid-cols-1')}>
          {book.sheets.length > 1 ? (
            <Field label="Sheet">
              <Select size="sm" label="Sheet" value={String(sheetIdx)} onChange={(v) => { setSheetIdx(Number(v)); setOpen(null); }}
                options={book.sheets.map((s, i) => ({ value: String(i), label: `${s.name}${s.rows.length ? '' : ' (empty)'}` }))} />
            </Field>
          ) : null}
          <Field label="Header row">
            <Select size="sm" label="Header row" value={String(choice)} onChange={(v) => setHeader({ for: table, choice: v === 'none' ? 'none' : Number(v) })} options={headerOptions} />
          </Field>
        </div>
      </div>
      {error ? <div className="text-[12.5px] text-err" role="alert">{error}</div> : null}
      {table?.truncated ? (
        <Warn>This sheet has {table.totalRows > table.rows.length ? fmt(table.totalRows) : 'more than ' + fmt(table.rows.length)} rows. Only the first {fmt(table.rows.length)} were read; an import takes up to {fmt(MAX_SHEET_ROWS)} cards, so split the sheet for the rest.</Warn>
      ) : null}

      {!cols.length ? <div className="rounded-lg border border-line bg-panel px-3 py-6 text-center text-[13px] text-muted">This sheet is empty. Choose another sheet or file.</div> : (
        <div className="overflow-hidden rounded-lg border border-line bg-panel" data-testid="sheet-columns">
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_190px] gap-3 border-b border-line px-3 py-2 text-[11.5px] font-medium text-muted">
            <span>Column</span><span>First values</span><span>Becomes</span>
          </div>
          <div className="max-h-[300px] overflow-auto scroll-quiet">
            {cols.map((c) => {
              const t = mapping[c.index] ?? 'ignore';
              return (
                <div key={c.index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_190px] items-center gap-3 border-b border-line px-3 py-1.5 last:border-b-0">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="w-6 shrink-0 text-[11px] text-faint tabular-nums">{c.letter}</span>
                    <span className={cx('truncate text-[13px]', t === 'ignore' ? 'text-muted' : 'font-medium')} title={c.label}>{c.label}</span>
                  </span>
                  <span className="truncate text-[12px] text-muted" title={c.samples.slice(0, 3).join('\n')}>{c.samples.slice(0, 3).join(' · ') || '—'}</span>
                  <Select size="sm" label={`${c.label} becomes`} value={t} onChange={(v) => setTarget(c.index, v)} options={TARGETS} />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {cols.length && !hasHeading ? <Warn>Choose the column that holds each card’s heading.</Warn> : null}
      {hasHeading && mapping.includes('subheading') && !firstLineOn ? (
        <div className="flex items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2 text-[12.5px] text-muted">
          <span className="flex-1">Each card keeps its key line, but “First line” is off in Layers, so it won’t show yet.</span>
          <Button size="sm" onClick={onShowFirstLine}>Show the first line</Button>
        </div>
      ) : null}

      {plan && hasHeading ? (
        <>
          <div className="flex flex-col gap-2" data-testid="sheet-mode">
            <div className="text-[12.5px] font-medium">What happens to each row</div>
            <div role="radiogroup" aria-label="What happens to each row" className="grid grid-cols-2 gap-2">
              <ModeCard selected={mode === 'rebuild'} disabled={!hasUrl} onSelect={() => setModeChoice('rebuild')} title="Keep the page’s image, change the name" testId="sheet-mode-rebuild">
                {hasUrl
                  ? <>Opens each row’s page, finds the image it shows and rebuilds it with the new heading: same photo, gradient, logo and key line.{known ? ` Uses the clean photos of ${fmt(known)} earlier cards.` : ' No earlier cards are imported yet (npm run import:relight), so only images found there can be rebuilt.'}</>
                  : <>Needs a Page URL column: map the column with each row’s arnifi.com link.</>}
              </ModeCard>
              <ModeCard selected={mode === 'ai'} onSelect={() => setModeChoice('ai')} title="Make new photos with AI" testId="sheet-mode-ai">
                Cards start without a background; Generate makes a new photo for each from the brief{mapping.includes('imagePrompt') ? ' and each row’s image prompt' : ''}.
              </ModeCard>
            </div>
            {mode === 'rebuild' && unchanged.length ? (
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted" data-testid="sheet-skip-same">
                <Checkbox checked={!keepSame} onCheckedChange={(v) => setKeepSame(!v)} label="Leave out rows whose name hasn’t changed" />
                Leave out the {plural(unchanged.length, 'row')} whose new name is the same as the current name
              </label>
            ) : null}
            {mode === 'rebuild' && !hasCurrent ? <div className="text-[12px] text-faint">Map a “Current name” column to leave out rows whose name hasn’t changed.</div> : null}
          </div>

          {candidates.length > 1 ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-panel px-3 py-2 text-[12.5px]" data-testid="sheet-rows">
              <span className="font-medium">Rows to import</span>
              <Segmented size="sm" className="shrink-0 whitespace-nowrap" value={range ? 'some' : 'all'} onChange={(v) => (v === 'all' ? setPick(null) : pickSome())}
                options={[{ value: 'all', label: `All ${fmt(candidates.length)}` }, { value: 'some', label: 'Only some rows' }]} />
              {range && pick ? (
                <span className="flex items-center gap-1.5 whitespace-nowrap text-muted">
                  from row
                  <span className="w-16"><Input aria-label="From row" inputMode="numeric" className="h-7 px-1.5 text-center tabular-nums" value={pick.from}
                    onChange={(e) => setPick({ ...pick, from: e.target.value })} data-testid="sheet-row-from" /></span>
                  to row
                  <span className="w-16"><Input aria-label="To row" inputMode="numeric" className="h-7 px-1.5 text-center tabular-nums" value={pick.to}
                    onChange={(e) => setPick({ ...pick, to: e.target.value })} data-testid="sheet-row-to" /></span>
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]" data-testid="sheet-summary">
            <span>
              <b className="font-semibold tabular-nums">{fmt(rows.length)}</b>
              {range ? ` of ${fmt(candidates.length)}` : ''} {(range ? candidates.length : rows.length) === 1 ? 'row becomes a card' : 'rows become cards'}
            </span>
            {skipSame ? <span className="text-muted">{plural(unchanged.length, 'row')} with an unchanged name left out</span> : null}
            {skipped.length ? <Toggle open={open === 'skipped'} onClick={() => setOpen(open === 'skipped' ? null : 'skipped')} tone="warn">{fmt(skipped.length)} skipped</Toggle> : null}
            {notes.length ? <Toggle open={open === 'notes'} onClick={() => setOpen(open === 'notes' ? null : 'notes')}>{plural(notes.length, 'note')}</Toggle> : null}
            {plan.empty && !range ? <span className="text-muted">{plural(plan.empty, 'empty row')} left out</span> : null}
          </div>
          {open === 'skipped' ? <Issues items={skipped.map((s) => ({ row: s.row, text: s.reason }))} /> : null}
          {open === 'notes' ? <Issues items={notes.map((n) => ({ row: n.row, text: n.note }))} /> : null}
          {plan.overLimit ? <Warn>{fmt(plan.overLimit)} more rows are past the {fmt(MAX_SHEET_ROWS)}-card limit and are left out. Split the sheet to import them.</Warn> : null}
          {range && !rows.length ? <Warn>No row in that range has a heading. Check the row numbers; they are the sheet’s own, as shown next to each card.</Warn> : null}

          {shown.length ? (
            <div className="flex flex-col gap-1.5" data-testid="sheet-preview">
              <div className="text-[12px] font-medium text-muted">
                {rows.length <= 5 ? (rows.length === 1 ? 'The card' : `All ${rows.length} cards`) : `The first 5 of ${fmt(rows.length)} cards`}
              </div>
              {shown.map((r) => <RowPreview key={r.row} r={r} />)}
            </div>
          ) : null}
          {rows.length && mode === 'rebuild' ? (
            <div className="text-[12px] text-muted">
              After creating, the studio reads each page (about 5 seconds a card) and shows the live image next to the new one.
              Images it can’t rebuild, because no clean photo is known for them, are listed for AI erase-and-retype.
            </div>
          ) : rows.length ? (
            <div className="text-[12px] text-muted">
              Cards start without a background. After creating, use Generate to make one per card from the brief
              {mapping.includes('imagePrompt') ? ' and each row’s image prompt' : ''}{runs > 1 ? `, up to ${MAX_GENERATE_CARDS} cards per run (${runs} runs for these)` : ''}.
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** One of the two things a row can become: a ringed card with a radio dot. */
function ModeCard({ selected, disabled, onSelect, title, children, testId }: { selected: boolean; disabled?: boolean; onSelect: () => void; title: string; children: React.ReactNode; testId: string }) {
  return (
    <button type="button" role="radio" aria-checked={selected} disabled={disabled} onClick={onSelect} data-testid={testId}
      className={cx('press flex flex-col items-start gap-1 rounded-lg border bg-panel p-3 text-left disabled:cursor-not-allowed disabled:opacity-60',
        selected ? 'border-ink shadow-[0_0_0_1px_#111]' : 'border-line hover:border-line-strong')}>
      <span className="flex items-center gap-2 text-[13px] font-semibold">
        <span className={cx('flex size-4 shrink-0 items-center justify-center rounded-full border', selected ? 'border-ink bg-ink text-white' : 'border-line-strong bg-panel')}>{selected ? <Check className="size-2.5" strokeWidth={3} /> : null}</span>
        {title}
      </span>
      <span className="pl-6 text-[12px] leading-relaxed text-muted">{children}</span>
    </button>
  );
}

function RowPreview({ r }: { r: SheetRow }) {
  const context = [r.country, r.category, r.authority].filter(Boolean).join(' · ');
  return (
    <div className="flex gap-3 rounded-lg border border-line bg-panel px-3 py-2">
      <span className="w-12 shrink-0 pt-px text-[11.5px] text-faint tabular-nums">Row {r.row}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium" title={r.heading}>{r.heading}</div>
        {r.subheading ? <div className="truncate text-[12px] text-muted" title={r.subheading}>{r.subheading}</div> : null}
        {context || r.highlights.length || r.imagePrompt || r.slug || r.url ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {context ? <span className="truncate text-[11.5px] text-muted">{context}</span> : null}
            {r.highlights.length ? <Badge>{plural(r.highlights.length, 'highlight')}</Badge> : null}
            {r.url ? <Badge>Page URL</Badge> : null}
            {r.imagePrompt ? <span title={r.imagePrompt}><Badge tone="info">Image prompt</Badge></span> : null}
            {r.slug ? <Badge tone="dark">{r.slug}</Badge> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Toggle({ open, onClick, tone, children }: { open: boolean; onClick: () => void; tone?: 'warn'; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={open} className={cx('inline-flex items-center gap-1 font-medium hover:underline', tone === 'warn' ? 'text-warn' : 'text-ink')}>
      {children}<ChevronDown className={cx('size-3 transition-transform duration-150', open && 'rotate-180')} />
    </button>
  );
}

/** Rows and what happened to them, the first 200 (a sheet with thousands of problems needs fixing at the source). */
function Issues({ items }: { items: { row: number; text: string }[] }) {
  return (
    <div className="max-h-48 overflow-auto rounded-lg border border-line bg-panel px-3 py-2 text-[12px] scroll-quiet" data-testid="sheet-issues">
      {items.slice(0, 200).map((x, i) => (
        <div key={`${x.row}:${i}`} className="flex gap-3 py-0.5">
          <span className="w-14 shrink-0 text-faint tabular-nums">Row {x.row}</span>
          <span className="min-w-0 text-muted">{x.text}</span>
        </div>
      ))}
      {items.length > 200 ? <div className="pt-1 text-faint">and {fmt(items.length - 200)} more</div> : null}
    </div>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-[#ecd9b3] bg-warn-bg px-3 py-2 text-[12.5px] text-[#7a4f10]">
      <AlertTriangle className="mt-px size-3.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
}
