/**
 * The link that opens the helper app in a Terminal window on this computer: the site and a one-time
 * connect code, base64url-encoded so it stays letters, digits, - and _ (the helper reads it in
 * apps/companion/src/connect.ts; the helper sets the link up the first time it runs, link.ts).
 */
export function helperLink(origin: string, code: string) {
  const b64 = btoa(`${origin}#${code}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `creative-studio://connect/${b64}`;
}
