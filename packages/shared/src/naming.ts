import { slugify } from './ids';

/**
 * Export file names (PRD §69): `{project}-{card}-{version}.{ext}` by default, configurable.
 * Cards made from a sheet add `{row}` (the sheet row, padded to sort: 007) and `{file}` (the
 * sheet's file name / slug column, or the card's name when the row has none).
 */
export const DEFAULT_NAMING = '{project}-{card}-{version}';

export const NAMING_TOKENS = ['project', 'card', 'version', 'n', 'w', 'h', 'country', 'status', 'row', 'file'] as const;

/** A sheet project names each image after its row: the sheet's own file name when it has that column. */
export const sheetNaming = (hasFileColumn: boolean) => (hasFileColumn ? '{file}' : '{row}-{card}');

/** A file name typed in a sheet, kept as typed where it is safe (case, _ and - stay); the export adds
 *  its own extension, so one typed in the sheet is dropped. */
export function fileStem(name: string) {
  return name.trim().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\.(jpe?g|png|webp|gif|avif)$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 120);
}

export function renderName(template: string, vars: Partial<Record<(typeof NAMING_TOKENS)[number], string | number>>, ext: string) {
  const base = (template || DEFAULT_NAMING).replace(/\{(\w+)\}/g, (_m, k: string) => {
    const v = (vars as Record<string, string | number | undefined>)[k];
    if (v === undefined || v === null) return '';
    if (k === 'version') return typeof v === 'number' ? `v${v}` : String(v);
    if (k === 'n') return String(v).padStart(2, '0');
    if (k === 'row') return v === '' ? '' : String(v).padStart(3, '0');
    if (k === 'file') return fileStem(String(v));
    return typeof v === 'number' ? String(v) : slugify(String(v), 80);
  });
  const clean = base.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '') || 'card';
  return `${clean}.${ext}`;
}

/** Makes every name in a set unique by suffixing -2, -3… */
export function uniqueNames(names: string[]) {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const k = n.toLowerCase();
    const c = seen.get(k) ?? 0;
    seen.set(k, c + 1);
    if (!c) return n;
    const dot = n.lastIndexOf('.');
    return `${n.slice(0, dot)}-${c + 1}${n.slice(dot)}`;
  });
}
