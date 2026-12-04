/**
 * Getting from the website to the helper app on this computer.
 *
 * The link opens the helper in a Terminal window on a computer where it is already set up: the site and
 * a one-time connect code, base64url-encoded so it stays letters, digits, - and _ (the helper reads it
 * in apps/companion/src/connect.ts and sets the link up the first time it runs, link.ts).
 *
 * The install command sets the helper up on any other Mac or Windows PC, no copy of the project needed:
 * it fetches the one-file helper from this site's /helper/ (apps/companion/scripts/build-helper.mjs),
 * then starts it with the connect code, and from then on the link works there too.
 */
export function helperLink(origin: string, code: string) {
  const b64 = btoa(`${origin}#${code}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `creative-studio://connect/${b64}`;
}

export type HelperOs = 'mac' | 'windows';

/** The one line to paste: Terminal on a Mac, PowerShell on Windows. */
export function installCommand(os: HelperOs, origin: string, code: string) {
  const line = `${origin}/#${code}`;
  return os === 'mac'
    ? `curl -fsSL ${origin}/helper/install.sh | bash -s '${line}'`
    : `$env:ACS_CONNECT='${line}'; irm ${origin}/helper/install.ps1 | iex`;
}

/** Whether the helper has been seen working from this browser, so the link is worth opening straight away. */
const HERE = 'acs-helper-on-this-computer';
export const helperIsHere = () => { try { return localStorage.getItem(HERE) === '1'; } catch { return false; } };
export const markHelperHere = () => { try { localStorage.setItem(HERE, '1'); } catch { /* storage blocked */ } };
