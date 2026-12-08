// The gateway's address, however it was pasted. Read by hand rather than by URL, so that what is checked here is exactly what is
// asked for: nothing a parser might read another way (a user name, a backslash, a number written oddly) gets through.

export type CleanAddress = { url: string } | { error: string };

const NOT_AN_ADDRESS = "That doesn't look like an address. It looks like https://name.example.com."; // DRAFT
const NEEDS_HTTPS = 'That address needs https://, so what you say stays private on the way.'; // DRAFT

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

  const here = isHere(host);
  if (scheme === 'http' && !here) return { error: NEEDS_HTTPS };
  const path = parts.map((p) => '/' + p).join('');
  return { url: `${scheme ?? (here ? 'http' : 'https')}://${host}${port ? ':' + port : ''}${path}` };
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

/** This very machine, as a simulator sees the Mac it is on. The gateway answers nothing else without https. */
const isHere = (host: string): boolean => host === 'localhost' || ipv4(host)?.[0] === 127;
