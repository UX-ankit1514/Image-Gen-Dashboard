/**
 * The creative-studio:// link: lets "Sign in with ChatGPT" on the website open the helper in a
 * Terminal window by itself, instead of the person copying a code and double-clicking a file.
 *
 * macOS: a tiny AppleScript app, ~/Applications/Creative Studio Helper.app, claims the link and opens
 * the launcher in a new Terminal window with it (opening the app directly just starts the helper).
 * Windows: a per-user registry entry (HKCU, no admin) runs "Creative Studio Helper.bat" with the link.
 * Both point at the launcher this helper runs from (home.ts): the one the website's install command
 * set up, or the repository's. The helper checks it whenever it starts (`ensureLink`), so a moved
 * folder or a switch between the two is picked up by itself.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { LINK_SCHEME } from './connect';
import { LAUNCHER } from './home';

/** Bump when the app or registry entry changes, so existing installs are rebuilt. */
const LINK_VERSION = 2;
const NAME = 'Creative Studio Helper';
const APP = join(homedir(), 'Applications', `${NAME}.app`);
const OPENER = join(APP, 'Contents', 'Resources', 'open-in-terminal.sh');
const MARK = join(APP, 'Contents', 'Resources', 'creative-studio-link.json');
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const WIN_KEY = `HKCU\\Software\\Classes\\${LINK_SCHEME}`;

export interface LinkResult { changed: boolean; problem: string | null }

function sh(cmd: string, args: string[]) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`${cmd} ${args[0] ?? ''}: ${(r.stderr || r.stdout || r.error?.message || `exit ${r.status}`).trim()}`);
  return r.stdout;
}

const mark = () => JSON.stringify({ version: LINK_VERSION, launcher: LAUNCHER });

/** An AppleScript string literal. */
const asString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** A bash single-quoted word. */
const shWord = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Run by the app with the link: starts the launcher in a new Terminal window. A throwaway .command
 * file carries the link, so Terminal needs no extra permission to run it.
 */
const openerScript = () => `#!/bin/bash
launcher=${shWord(LAUNCHER)}
link="\${1:-}"
# only the website's own link shape: letters, digits, - _ and /, nothing a shell could act on
if [ -n "$link" ] && ! [[ "$link" =~ ^creative-studio://[A-Za-z0-9/_-]*$ ]]; then exit 1; fi
tmp="$(mktemp -d "\${TMPDIR:-/tmp}/creative-studio.XXXXXX")" || exit 1
cmd="$tmp/${NAME}.command"
{
  echo '#!/bin/bash'
  printf 'rm -rf %q\\n' "$tmp"
  printf 'exec %q' "$launcher"
  [ -n "$link" ] && printf ' %q' "$link"
  echo
} > "$cmd"
chmod +x "$cmd"
open -a Terminal "$cmd"
`;

function installMac(force: boolean): LinkResult {
  try { if (!force && readFileSync(MARK, 'utf8') === mark()) return { changed: false, problem: null }; } catch { /* not installed yet */ }
  const tmp = mkdtempSync(join(tmpdir(), 'acs-link-'));
  try {
    const script = join(tmp, 'helper.applescript');
    const built = join(tmp, `${NAME}.app`);
    writeFileSync(script, [
      `property opener : ${asString(OPENER)}`,
      'on open location theURL',
      '\tdo shell script "/bin/bash " & quoted form of opener & " " & quoted form of theURL',
      'end open location',
      'on run',
      '\tdo shell script "/bin/bash " & quoted form of opener',
      'end run',
    ].join('\n'));
    sh('osacompile', ['-o', built, script]);
    const plist = join(built, 'Contents', 'Info.plist');
    sh('plutil', ['-replace', 'CFBundleIdentifier', '-string', 'com.arnifi.creative-studio-helper', plist]);
    sh('plutil', ['-replace', 'CFBundleURLTypes', '-json', JSON.stringify([{ CFBundleURLName: NAME, CFBundleURLSchemes: [LINK_SCHEME] }]), plist]);
    sh('plutil', ['-replace', 'LSUIElement', '-bool', 'YES', plist]);   // no Dock icon flashing by
    writeFileSync(join(built, 'Contents', 'Resources', 'open-in-terminal.sh'), openerScript(), { mode: 0o755 });
    writeFileSync(join(built, 'Contents', 'Resources', 'creative-studio-link.json'), mark());
    sh('codesign', ['--force', '--deep', '--sign', '-', built]);       // Info.plist changed: seal it again
    mkdirSync(join(homedir(), 'Applications'), { recursive: true });
    rmSync(APP, { recursive: true, force: true });
    sh('ditto', [built, APP]);
    if (existsSync(LSREGISTER)) sh(LSREGISTER, ['-f', APP]);
    return { changed: true, problem: null };
  } catch (e) {
    return { changed: false, problem: (e as Error).message };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function installWindows(force: boolean): LinkResult {
  const comspec = process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe';
  // a new console window runs the launcher with the link; the link holds only letters, digits, - _ and /
  const command = `"${comspec}" /c start "${NAME}" "${LAUNCHER}" "%1"`;
  try {
    if (!force) {
      const r = spawnSync('reg', ['query', `${WIN_KEY}\\shell\\open\\command`, '/ve'], { encoding: 'utf8', windowsHide: true });
      if (r.status === 0 && r.stdout.includes(command)) return { changed: false, problem: null };
    }
    sh('reg', ['add', WIN_KEY, '/ve', '/d', `URL:${NAME}`, '/f']);
    sh('reg', ['add', WIN_KEY, '/v', 'URL Protocol', '/d', '', '/f']);
    sh('reg', ['add', `${WIN_KEY}\\shell\\open\\command`, '/ve', '/d', command, '/f']);
    return { changed: true, problem: null };
  } catch (e) {
    return { changed: false, problem: (e as Error).message };
  }
}

/** Sets the link up, or repairs it when the launcher moved. Cheap when it is already right. ACS_LINK=off skips it. */
export function ensureLink(force = false): LinkResult {
  if (process.env.ACS_LINK === 'off' && !force) return { changed: false, problem: null };
  if (!existsSync(LAUNCHER)) return { changed: false, problem: `The launcher is missing: ${LAUNCHER}` };
  if (platform() === 'darwin') return installMac(force);
  if (platform() === 'win32') return installWindows(force);
  return { changed: false, problem: 'Opening the helper from the website works on Mac and Windows only.' };
}

export function removeLink(): LinkResult {
  try {
    if (platform() === 'darwin') {
      if (existsSync(APP) && existsSync(LSREGISTER)) spawnSync(LSREGISTER, ['-u', APP]);
      rmSync(APP, { recursive: true, force: true });
    } else if (platform() === 'win32') {
      spawnSync('reg', ['delete', WIN_KEY, '/f'], { windowsHide: true });
    }
    return { changed: true, problem: null };
  } catch (e) {
    return { changed: false, problem: (e as Error).message };
  }
}
