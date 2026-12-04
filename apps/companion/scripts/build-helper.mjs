/**
 * The helper as the website hands it out, so any Mac or Windows PC can run it without a copy of this
 * project: one JavaScript file that needs only Node 22+, next to the install scripts that fetch it.
 * The web build serves the folder at /helper/ (apps/web/scripts/build-vercel.mjs), and the website's
 * "Sign in with ChatGPT" shows the command for this computer (apps/web/src/lib/helperLink.ts).
 *
 *   node apps/companion/scripts/build-helper.mjs [outDir]     (default: apps/web/public/helper)
 *
 * Its first line marks the file as the helper: the install scripts and the launchers check it before
 * replacing a working copy, so an error page or a captive portal can never take its place.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const companion = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MARK = '// creative-studio-helper bundle';

export async function buildHelper(outDir = join(companion, '..', 'web', 'public', 'helper')) {
  mkdirSync(outDir, { recursive: true });
  const outfile = join(outDir, 'creative-studio-helper.mjs');
  await build({
    entryPoints: [join(companion, 'src', 'cli.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    jsx: 'automatic',
    legalComments: 'none',
    logLevel: 'warning',
    define: { __ACS_BUNDLE__: 'true' },
    // CommonJS dependencies inside an ES module bundle still call require()
    banner: { js: `${MARK}\nimport { createRequire } from 'node:module'; const require = createRequire(import.meta.url);` },
  });
  // cli.ts's `#!… tsx` line means nothing here (the launchers run node): the mark goes first
  writeFileSync(outfile, readFileSync(outfile, 'utf8').replace(/^#![^\n]*\n/, ''));
  for (const f of ['install.sh', 'install.ps1']) copyFileSync(join(companion, 'install', f), join(outDir, f));
  return outDir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(`Helper written to ${await buildHelper(process.argv[2] ? resolve(process.argv[2]) : undefined)}`);
}
