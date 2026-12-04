/**
 * Where the helper lives on this computer.
 *
 * Set up from the website (any Mac or Windows PC, no copy of this project needed): the website's
 * install command (apps/companion/install/) puts the one-file helper and its launcher in
 * ~/.arnifi-companion/app, plus a private Node.js there only when the computer had no Node 22+.
 * ChatGPT's tool (the Codex CLI) goes in ~/.arnifi-companion/tools when the helper installs it.
 *
 * Run from this repository (`npm run companion`), the launcher is the one at the repository root.
 */
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Set to true by the website's build of the helper (apps/companion/scripts/build-helper.mjs). */
declare const __ACS_BUNDLE__: boolean | undefined;
export const BUNDLED = typeof __ACS_BUNDLE__ !== 'undefined' && __ACS_BUNDLE__ === true;

export const DIR = join(homedir(), '.arnifi-companion');
export const TOOLS = join(DIR, 'tools');

const HOME = BUNDLED ? dirname(fileURLToPath(import.meta.url)) : fileURLToPath(new URL('../../..', import.meta.url)).replace(/[\\/]$/, '');

/** What the creative-studio:// link starts: double-clickable, and it runs `connect` with the link. */
export const LAUNCHER = join(HOME, `Creative Studio Helper.${platform() === 'win32' ? 'bat' : 'command'}`);
