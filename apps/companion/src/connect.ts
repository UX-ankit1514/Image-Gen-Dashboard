/**
 * The "connect code" the dashboard shows: the site and its one-time pairing code in one line, so a
 * single paste connects this computer to the right site.   https://studio.example.com/#123456
 *
 * The same pair also arrives as a link the website opens ("Sign in with ChatGPT"), which starts the
 * helper in a Terminal window:   creative-studio://connect/<base64url of "https://studio.example.com#123456">
 * Base64url keeps the link to letters, digits, - and _, so no shell (bash, cmd.exe) can misread it.
 */
export type ConnectCode = { url: string; code: string; link: boolean } | { error: string };

export const LINK_SCHEME = 'creative-studio';

export const isLink = (text: string) => text.trim().toLowerCase().startsWith(`${LINK_SCHEME}:`);

export function parseConnectCode(input: string): ConnectCode {
  const text = input.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!text) return { error: 'Nothing was pasted.' };
  if (isLink(text)) {
    const m = text.match(/^creative-studio:\/\/connect\/([A-Za-z0-9_-]+)\/?$/i);
    const decoded = m ? Buffer.from(m[1], 'base64url').toString('utf8') : '';
    const parsed = decoded ? parseConnectCode(decoded) : null;
    return parsed && !('error' in parsed) ? { ...parsed, link: true } : { error: 'That link from the website is not complete. Press Sign in with ChatGPT on the website again.' };
  }
  if (/^\d{6}$/.test(text)) return { error: 'That is only the 6-digit code. Use the Copy button on the website and paste the whole line.' };
  const m = text.match(/^(\S+?)(?:\/?#|\s+)(\d{6})$/);
  if (!m) return { error: 'That does not look like a connect code. Use the Copy button on the website and paste the whole line.' };
  const site = /^[a-z][a-z0-9+.-]*:\/\//i.test(m[1]) ? m[1] : `https://${m[1]}`;
  let url: URL;
  try { url = new URL(site); } catch { return { error: 'The website address in that code is not valid.' }; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: 'The website address in that code is not valid.' };
  return { url: url.origin, code: m[2], link: false };
}
