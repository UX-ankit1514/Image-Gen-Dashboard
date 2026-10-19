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

AI Connections → **Sign in with ChatGPT** opens the helper app in a Terminal window on your Mac or
Windows PC (this project folder and Node.js are needed there). The browser asks to open "Creative
Studio Helper" once; tick "Always allow". The helper connects itself to the site (it asks y/n first for a
site it hasn't seen), runs ChatGPT's own sign-in in your browser when Codex isn't signed in yet (and
offers to install Codex when it's missing), then stays open and makes the images. Leave the window open.
The Generate page has the same button when no image AI is ready.

The button works through a `creative-studio://` link that the helper sets up the first time it runs
(`~/Applications/Creative Studio Helper.app` on Mac, a per-user registry entry on Windows). If nothing
opens on a new computer, use "Nothing opened?" in the dialog once:

1. Copy the connect code.
2. Double-click `Creative Studio Helper.command` (Mac) or `Creative Studio Helper.bat` (Windows).
3. Paste the code when it asks and press Enter. Leave the window open.

From then on the button opens the helper by itself. Prefer a terminal?

```bash
npm run companion -- connect "http://localhost:5173/#123456"   # pair with the code from the website, then run
npm run companion                                              # run (already paired)
npm run companion -- link                                      # set the creative-studio:// link up again (unlink removes it)
```

Only one helper runs per computer; a second one says so and leaves. Windows support (finding `claude`
and `codex`, npm `.cmd` shims, stopping a cancelled job) is covered by unit tests but has not been run on
a real Windows PC yet, and neither has opening the helper from the website on Windows.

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
| `npm run e2e` | PRD §102 end to end through the UI on a live Arnifi section (needs `npm run dev`) |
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

Read next: [docs/architecture.md](docs/architecture.md) · [docs/deploy.md](docs/deploy.md) ·
[docs/prd-traceability.md](docs/prd-traceability.md) · [docs/legacy-behavior.md](docs/legacy-behavior.md)
