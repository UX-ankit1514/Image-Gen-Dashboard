# Arnifi Creative Studio

A persistent visual workspace for Arnifi's branded marketing cards (PRD: `~/Documents/Dashboard PRD.rtf`).
Paste an Arnifi page or section, see what was found, create cards, edit them on a real canvas, review and
approve, export — and come back a week later to find every card, version, position, approval and source
link exactly where you left it. AI (your own ChatGPT / Claude subscriptions) helps; it is never required.

```
URL ─► scan (legacy Arnifi extractor) ─► pages + images ─► cards ─► editor ─► review ─► export ZIP
                                                   ▲                    │
                     ChatGPT / Claude via the Local Companion ──────────┘  (suggestions, copy, backgrounds)
```

## Run it locally

Requirements (macOS): Node ≥ 22.17, Java 21 (Firestore emulator), Google Chrome, `brew install minio python@3.12`,
Firebase CLI (`npm i -g firebase-tools`).

```bash
npm install
(cd python && python3.12 -m venv venv && venv/bin/pip install -r requirements.txt)
npm run dev            # MinIO + Firestore/Functions emulators + Worker + SPA
open http://localhost:5173
```

`npm run dev` keeps emulator data in `.data/` between runs. Emulator UI: http://127.0.0.1:4000.

### Connect your AI subscriptions (optional)

AI Connections → **Sign in with ChatGPT** works on any Mac or Windows PC, with nothing to send
anyone: no project folder, no file.

- **First time on a computer**, the dialog shows one command with a one-time connect code in it
  (Terminal on Mac, PowerShell on Windows). It downloads the helper from the site's `/helper/`
  (`curl … /helper/install.sh | bash` or `irm … /helper/install.ps1 | iex`) into
  `~/.arnifi-companion/app`, plus a private Node.js only when the computer has no Node 22+. No admin
  password. Then the helper starts in that window: it connects to the site, installs ChatGPT's tool
  (the Codex CLI) into `~/.arnifi-companion/tools` when it's missing, opens ChatGPT's own sign-in page
  in the browser and stays open to make the images. The launcher it leaves there updates the helper
  from the site on every start.
- **After that**, the button opens the helper by itself through a `creative-studio://` link that the
  helper sets up (`~/Applications/Creative Studio Helper.app` on Mac, a per-user registry entry on
  Windows). The browser asks to open "Creative Studio Helper" once; tick "Always allow". Leave the
  window open. A browser can't tell whether that link opens anything, so the dialog leads with the
  install command until it has seen the helper work from that browser ("Already set up on this
  computer?" opens it right away).

The Generate page has the same button when no image AI is ready. The helper itself is built from
`apps/companion` into one file by `npm run build:helper` (the Vercel build does it too).

Working on this project, you can also run the helper from the repository:

```bash
npm run companion -- connect "http://localhost:5173/#123456"   # pair with the code from the website, then run
npm run companion                                              # run (already paired)
npm run companion -- link                                      # point the creative-studio:// link at this repository (unlink removes it)
```

Only one helper runs per computer; a second one says so and leaves. Windows support (finding `claude`
and `codex`, npm `.cmd` shims, stopping a cancelled job) is covered by unit tests but has not been run on
a real Windows PC yet, and neither have the Windows install command and opening the helper from the
website on Windows. The Mac install command has been run end to end (with and without Node.js).

The companion runs the official `claude` (Claude Code, signed in with Claude Pro/Max) and `codex`
(signed in with ChatGPT) CLIs. It refuses API-key sign-ins and strips API keys from the environment, so a
subscription is never swapped for paid API usage.

## Tests

| Command | What it proves |
|---|---|
| `npm test` | unit tests: overrides, size ladder, resize, layout warnings, intent router, prompt composer, naming, crypto, matcher |
| `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm test` | domain flows against the emulator (versions, approval pointer, export safety, batch, project defaults, transactions) |
| `npm run test:py` | the scanner on recorded Arnifi pages — legacy extractor output unchanged, change detection, SSRF blocks |
| `npm run parity` | **the renderer gate**: 15 shipped cards rebuilt from their photos, 12 bit-identical, all ≤ 0.12/255 |
| `npm run e2e` | PRD §102 end to end through the UI on a live Arnifi section, and Import from sheet with `tests/fixtures/listing-sheet.xlsx` (needs `npm run dev`) |
| `npm run typecheck` | everything compiles |

## Layout

```
apps/web          Vite React SPA + Hono API on a Cloudflare Worker
apps/functions    Firebase Functions (Node): ingest, render, export, services-listing browser step
apps/companion    Local Companion CLI (claude / codex)
python/           Firebase Functions (Python): the scanner; legacy_pipeline/ is a verbatim copy of arnifi-studio/pipeline
packages/types    Design JSON + domain + API schemas (zod)
packages/renderer CardScene (the one renderer), recipes, gradient presets, resize, layout warnings, legacy mapping
packages/raster   Design → pixels with Chrome at 2× + Pillow-exact Lanczos (export + previews)
packages/firestore domain services over Firestore (REST for the Worker, Admin SDK in Functions)
packages/providers AI provider contract, intent router, prompt composer, OAuth (PKCE) scaffold
packages/scraper  SSRF-safe fetch, image analysis (variants, dHash, ink score), in-page services fetch
packages/storage  S3-compatible client (R2 in production, MinIO locally)
tools/parity      visual-regression gate against shipped cards
tools/import-legacy  bulk import of previous card runs into projects
tests/e2e         Playwright (PRD §102)
docs/             legacy-behavior · architecture · deploy · prd-traceability
```

### Import from sheet

New Project → **Import from sheet** makes one card per row of an `.xlsx`, `.xls` or `.csv` file. The file is
read in the browser (SheetJS CE 0.20.3 from the SheetJS CDN, loaded only when a workbook is chosen; CSV
needs no library). Columns are matched by header name and every match can be changed; only the heading is
required. Cards start without a background, so **Generate** makes one per row (up to 200 per run); a row's
image prompt becomes that card's request. Exports are named after the sheet's file name column (`{file}`),
or `{row}-{card}` without one, and INDEX.csv lists each image's sheet row. The sample sheet is made by
`node tests/fixtures/make-listing-sheet.mjs`.

#### Keep the page's image, change the name

For a sheet of renames (a Page URL column, and ideally a "Current Name" next to the "New Name"), choose
**Keep the page's image, change the name**. For each row the studio reads the page, finds the image it shows
(product pages keep it behind a Flight reference: `packages/scraper/src/flight.ts`), and looks up which earlier
card that image is, by the file name the site kept. It rebuilds that old card from its clean photo and compares
the rebuild with the live image at thumbnail size, so only a proven match is used. Then it builds the same card
with the new heading: same photo, crop, gradient, logo, key line and position. **Live vs new** (`/p/:pid/live`)
shows each live image next to its replacement. Images that aren't earlier cards (the old name is baked in and
there is no clean photo) are listed for AI erase-and-retype. Rows whose name doesn't change are left out.

The earlier cards come from the relight run (`~/Desktop/files/new images/_system`, one `sources.json` per page).
Import them once per environment; it is safe to run again:

```bash
npm run import:relight                                   # local app
npm run import:relight -- --url https://<deployment>     # another deployment
```

Cards with `stack: legacy` (109 of 379) were drawn in the system serif; they match the live images when
rendered on a Mac, and differ slightly when rendered on Linux (Vercel).

### Deleting a project

Projects → a project's **⋯ → Delete…** (or **More → Delete project…** inside it). The project is hidden at
once and a `project.delete` job removes its documents (cards, versions, feedback, pages, snapshots, revisions,
changes, references, suggestions, assets, scans, batches, exports, jobs, activity) and every file in its storage
folder (`packages/firestore/src/services/deleteProject.ts`). Images a duplicate still shows are handed to that
duplicate instead; global assets and card sources are never touched. One `project.deleted` entry stays in the
activity log.

Read next: [docs/architecture.md](docs/architecture.md) · [docs/deploy.md](docs/deploy.md) ·
[docs/prd-traceability.md](docs/prd-traceability.md) · [docs/legacy-behavior.md](docs/legacy-behavior.md)
