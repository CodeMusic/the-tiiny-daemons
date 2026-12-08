// The app's colours in DAEMONS mode. Regular mode's are the system's own (use.tsx).
import type { Daemon, Palette } from '../daemons/catalog';

export type Scheme = 'light' | 'dark';
export type Colour = 'page' | 'card' | 'fill' | 'text' | 'soft' | 'faint' | 'line' | 'stage' | 'tint' | 'onTint' | 'on' | 'good' | 'warn' | 'bad' | 'mine' | 'mineText' | 'theirs' | 'theirsText';
export type Theme = { scheme: Scheme } & Record<Colour, string>;

const READABLE = 4.5; // WCAG AA, for words of any size

const PLAIN: Palette = {
  bg: '#0e0e11', card: '#1c1c21', text: '#f2f2f5', mine: '#4a4a55', mineText: '#ffffff', theirs: '#26262d', theirsText: '#f2f2f5', accent: '#b4b4c6',
};
const SIGNS = {
  light: { good: '#248a3d', warn: '#b25000', bad: '#d70015' },
  dark: { good: '#30d158', warn: '#ffb340', bad: '#ff6961' },
};

/** The chosen daemon's colours; with none chosen, plain and dark. */
export function themeFor(daemon: Daemon | null, scheme: Scheme): Theme {
  return daemon ? themeOf(daemon.palette[scheme], scheme) : themeOf(PLAIN, 'dark');
}

function themeOf({ bg: page, card, text, mine, mineText, theirs, theirsText, accent: tint }: Palette, scheme: Scheme): Theme {
  const fill = mix(card, text, 0.08);
  const { good, warn, bad } = SIGNS[scheme];
  const read = (colour: string, on = [page, card]) => readable(colour, on);
  return {
    scheme, page, card, fill, text, tint, onTint: page, on: tint, mine, mineText, theirs, theirsText,
    soft: read(mix(text, card, 0.3), [page, card, fill]),
    faint: read(mix(text, card, 0.5)),
    line: mix(card, text, 0.18),
    stage: scheme === 'dark' ? mix(card, text, 0.36) : card, // what a sprite stands on: some are nearly black
    good: read(good), warn: read(warn), bad: read(bad),
  };
}

/** The colour, made darker or lighter until it can be read on all of these. */
function readable(colour: string, on: string[]): string {
  const worst = (c: string) => Math.min(...on.map((o) => contrast(c, o)));
  const end = worst('#000000') > worst('#ffffff') ? '#000000' : '#ffffff';
  for (let part = 0; part < 1; part += 0.04) {
    const tried = mix(colour, end, part);
    if (worst(tried) >= READABLE) return tried;
  }
  return end;
}

/** `a`, with this much of `b` in it: 0 to 1. */
function mix(a: string, b: string, part: number): string {
  const to = rgb(b);
  return '#' + rgb(a).map((v, i) => Math.round(v + (to[i] - v) * part).toString(16).padStart(2, '0')).join('');
}

/** The WCAG contrast of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

function light(colour: string): number {
  const [r, g, b] = rgb(colour).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const rgb = (colour: string): number[] => [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
