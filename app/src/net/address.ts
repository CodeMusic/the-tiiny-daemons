// The gateway's address, however it was pasted. Read by hand rather than by URL, so that what is checked here is exactly what is
// asked for: nothing a parser might read another way (a user name, a backslash, a number written oddly) gets through.

export type CleanAddress = { url: string } | { error: string };

const NOT_AN_ADDRESS = "That doesn't look like an address. It looks like https://name.example.com, or http://192.168.1.5:4710 at home.";
const ONLY_AT_HOME = 'That address needs https://, so what you say stays private on the way. Plain http:// is only for an address at home.';

const SHAPE = /^(?:([a-z][a-z0-9+.-]*):\/\/)?([a-z0-9.-]+)(?::(\d{1,5}))?(\/[a-z0-9._~\/-]*)?$/i;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function cleanAddress(raw: string): CleanAddress {
  // Spaces anywhere (a paste broken over two lines), marks that can't be seen, and the <> some apps put round a link.
  const typed = raw.replace(/[\s​-‏⁠﻿]+/g, '').replace(/^<(.*)>$/, '$1').replace(/[?#].*$/, '');
  const m = SHAPE.exec(typed);
  if (!m) return { error: NOT_AN_ADDRESS };
  const scheme = m[1]?.toLowerCase();
  const host = m[2].toLowerCase();
  const port = m[3];
  if (scheme && scheme !== 'http' && scheme !== 'https') return { error: NOT_AN_ADDRESS };
  if (!isHost(host) || (port && (Number(port) < 1 || Number(port) > 65535))) return { error: NOT_AN_ADDRESS };
  const parts = (m[4] ?? '').split('/').filter(Boolean);
  if (parts.some((p) => /^\.+$/.test(p))) return { error: NOT_AN_ADDRESS };
  if (/^(v1|health)$/i.test(parts.at(-1) ?? '')) parts.pop();

  const home = isHome(host);
  if (scheme === 'http' && !home) return { error: ONLY_AT_HOME };
  const path = parts.map((p) => '/' + p).join('');
  return { url: `${scheme ?? (home ? 'http' : 'https')}://${host}${port ? ':' + port : ''}${path}` };
}

function ipv4(host: string): number[] | null {
  const parts = host.split('.');
  const ok = parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
  return ok ? parts.map(Number) : null;
}

function isHost(host: string): boolean {
  if (host === 'localhost' || ipv4(host)) return true;
  const labels = host.split('.');
  // A last part that starts with a digit is an IP address gone wrong, or one written to fool a reader.
  return labels.length > 1 && labels.every((l) => LABEL.test(l)) && /^[a-z]/.test(labels[labels.length - 1]);
}

/** This machine, the home network, a .local name, or a private tailnet's 100.64.0.0/10. */
function isHome(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.local')) return true;
  const ip = ipv4(host);
  if (!ip) return false;
  const [a, b] = ip;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
