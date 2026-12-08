// The shared arithmetic of a mind: what a damaged one is made into, and the curve a mood follows. Pure; no clock.
import type { Axis, Mind, MindConfig, Trait } from './types';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const TRAITS: readonly Trait[] = ['O', 'C', 'E', 'A', 'N'];
export const AXES: readonly Axis[] = ['glad', 'mad', 'sad', 'afraid', 'companionship', 'belonging', 'engagement', 'excitement'];
/** A shift up in these is unpleasant; in the other five, a shift down is. */
export const UNPLEASANT: ReadonlySet<Axis> = new Set<Axis>(['mad', 'sad', 'afraid']);
/** What the `why` of a thought may be at its longest. */
export const MAX_WHY = 120;
export const MAX_EXTREMES = 100;

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
export const isTime = finite;

/** n kept in -10..10 (or lo..hi); NaN and what is not a number become `fallback`. */
export function clamp(n: unknown, fallback = 0, lo = -10, hi = 10): number {
  if (typeof n !== 'number' || Number.isNaN(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

/** The config as numbers that can be used: out of range or missing becomes the default or the nearest limit. */
export type Sane = { strength: number, T: number, ruminate: boolean, maxRounds: number, drift: boolean, driftMs: number, most: number, extreme: number, window: number, every: number };
export function sane(cfg: MindConfig): Sane {
  const num = (n: unknown, standard: number, lo: number, hi: number) => (finite(n) ? Math.min(hi, Math.max(lo, n)) : standard);
  return {
    strength: num(cfg?.strength, 1, 0, 5),
    T: num(cfg?.returnHours, 4, 0.01, 720) * HOUR,
    ruminate: cfg?.ruminate !== false,
    maxRounds: Math.round(num(cfg?.maxRounds, 3, 0, 10)),
    drift: cfg?.drift !== false,
    driftMs: num(cfg?.driftHours, 6, 0.01, 72) * HOUR,
    most: num(cfg?.driftMost, 4, 0, 20),
    extreme: num(cfg?.driftAt, 8, 1, 10),
    window: num(cfg?.driftDays, 3, 0.1, 14) * DAY,
    every: num(cfg?.driftEvery, 1, 0.1, 14) * DAY,
  };
}

/** One line, quotation marks softened, at most MAX_WHY characters. */
export function oneLine(why: unknown): string {
  const line = (typeof why === 'string' ? why : '').replace(/\s+/g, ' ').replace(/"/g, "'").trim();
  return line.length > MAX_WHY ? `${line.slice(0, MAX_WHY - 1).trimEnd()}…` : line;
}

/** A mind with everything in range and nothing missing; `now` stands in for any time that is not one. A copy. */
export function normalize(mind: Mind, now: number): Mind {
  const base = { p: {} as Mind['p'], m: {} as Mind['m'] as unknown as Record<Axis, number> };
  const p = {} as Mind['p'];
  const m = {} as Mind['m'];
  for (const t of TRAITS) {
    base.p[t] = clamp(mind?.base?.p?.[t]);
    p[t] = clamp(mind?.p?.[t], base.p[t]);
  }
  for (const a of AXES) {
    base.m[a] = clamp(mind?.base?.m?.[a]);
    const e = mind?.m?.[a];
    m[a] = { v: clamp(e?.v, base.m[a]), at: finite(e?.at) ? e.at : now };
  }
  const th = mind?.thought;
  const thought = th && AXES.includes(th.axis) && finite(th.since) && finite(th.rounds) && th.rounds >= 1
    ? { axis: th.axis, why: oneLine(th.why), rounds: Math.min(10, Math.round(th.rounds)), since: th.since }
    : null;
  const extreme = (Array.isArray(mind?.extreme) ? mind.extreme : [])
    .filter((e) => e && AXES.includes(e.axis) && (e.sign === 1 || e.sign === -1) && finite(e.from) && finite(e.to) && e.from <= e.to)
    .map((e) => ({ axis: e.axis, sign: e.sign, from: e.from, to: e.to }));
  const drifted: Mind['drifted'] = {};
  for (const t of TRAITS) if (finite(mind?.drifted?.[t])) drifted[t] = mind.drifted[t];
  return { base: { p: base.p, m: base.m as unknown as Mind['base']['m'] }, p, m, thought, extreme, drifted, seen: finite(mind?.seen) ? mind.seen : now };
}

/** When a thought stops holding its axis. */
export const holdEnd = (th: { rounds: number, since: number }, T: number): number => th.since + th.rounds * T;

export type Seg = { t0: number, t1: number, y0: number, y1: number };

/** The curve an axis follows from its `at` on: held through its thought, a straight line to base, then base. */
export function track(mind: Mind, axis: Axis, T: number): Seg[] {
  const { v, at } = mind.m[axis];
  const b = mind.base.m[axis];
  const th = mind.thought?.axis === axis ? mind.thought : null;
  const segs: Seg[] = [];
  let from = at;
  if (th) {
    const end = holdEnd(th, T);
    if (end > at) segs.push({ t0: at, t1: end, y0: v, y1: v });
    from = Math.max(at, end);
  }
  segs.push({ t0: from, t1: from + T, y0: v, y1: b }, { t0: from + T, t1: Infinity, y0: b, y1: b });
  return segs;
}

const at = (s: Seg, t: number): number => (s.y0 === s.y1 ? s.y0 : s.y0 + ((s.y1 - s.y0) * (t - s.t0)) / (s.t1 - s.t0));

/** The value of an axis at `now` of a normalised mind. Before its `at`, or with no clock, the value stored. */
export function valueAt(mind: Mind, axis: Axis, now: number, T: number): number {
  const e = mind.m[axis];
  if (!finite(now) || !(now > e.at)) return e.v;
  for (const s of track(mind, axis, T)) if (now < s.t1) return clamp(at(s, now), e.v);
  return mind.base.m[axis];
}

/** The stretches of [lo, hi] in which sign * value is `extreme` or more, as [from, to] in whole milliseconds. */
export function extremeSpans(segs: Seg[], sign: 1 | -1, extreme: number, lo: number, hi: number): [number, number][] {
  const out: [number, number][] = [];
  for (const s of segs) {
    const a = Math.max(s.t0, lo);
    const b = Math.min(s.t1, hi);
    if (!(b > a)) continue;
    const y0 = sign * at(s, a);
    const y1 = sign * at(s, b);
    let span: [number, number] | null = null;
    if (y0 >= extreme && y1 >= extreme) span = [a, b];
    else if (y0 >= extreme || y1 >= extreme) {
      const cross = a + ((extreme - y0) / (y1 - y0)) * (b - a);
      span = y0 >= extreme ? [a, cross] : [cross, b];
    }
    if (!span) continue;
    const last = out[out.length - 1];
    if (last && span[0] <= last[1]) last[1] = span[1];
    else out.push(span);
  }
  return out.map(([x, y]) => [Math.round(x), Math.round(y)] as [number, number]).filter(([x, y]) => y > x);
}
