import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fontStack } from './css';

const BRAND = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'brand');

describe('system-font cards (relight stack: legacy)', () => {
  it('ask for Times and Helvetica first (macOS stays identical), then the bundled stand-ins', () => {
    expect(fontStack('serif')).toBe('Times, Tinos, serif');
    expect(fontStack('sans-serif')).toBe('Helvetica, Arimo, sans-serif');
  });

  it('the stand-ins are bundled for renders (fonts-local.css) and the browser (fonts.css), regular and bold', () => {
    const local = readFileSync(join(BRAND, 'fonts-local.css'), 'utf8');
    for (const family of ['Tinos', 'Arimo']) {
      for (const weight of ['400', '700']) {
        expect(local).toMatch(new RegExp(`font-family: '${family}';[^}]*font-weight: ${weight};`));
      }
    }
    expect(readFileSync(join(BRAND, 'fonts.css'), 'utf8')).toContain("font-family: 'Tinos'");
    for (const m of local.matchAll(/url\((fonts\/[^)]+)\)/g)) expect(existsSync(join(BRAND, m[1])), m[1]).toBe(true);
  });
});
