// settle: what a mind did while nobody was looking. Extremes since `seen`, drift from them, a thought that ended.
import {
  AXES, MAX_EXTREMES, TRAITS, clamp, extremeSpans, holdEnd, isTime, normalize, sane, track, valueAt, type Sane,
} from './curve';
import type { Axis, Mind, MindConfig, Trait } from './types';

/** The spec's drift table: time at an extreme of this axis moves these traits one point each. The far ends do the reverse. */
export const DRIFT: { axis: Axis, sign: 1 | -1, moves: Partial<Record<Trait, 1 | -1>> }[] = [
  { axis: 'afraid', sign: 1, moves: { N: 1, E: -1 } },
  { axis: 'afraid', sign: -1, moves: { N: -1, E: 1 } },
  { axis: 'excitement', sign: 1, moves: { E: 1 } },
  { axis: 'excitement', sign: -1, moves: { E: -1 } },
  { axis: 'mad', sign: 1, moves: { A: -1 } },
  { axis: 'mad', sign: -1, moves: { A: 1 } },
  { axis: 'companionship', sign: 1, moves: { A: 1 } },
  { axis: 'companionship', sign: -1, moves: { A: -1 } },
  { axis: 'belonging', sign: 1, moves: { A: 1 } },
  { axis: 'belonging', sign: -1, moves: { A: -1 } },
  { axis: 'sad', sign: 1, moves: { N: 1 } },
  { axis: 'sad', sign: -1, moves: { N: -1 } },
  { axis: 'glad', sign: 1, moves: { N: -1 } },
  { axis: 'glad', sign: -1, moves: { N: 1 } },
  { axis: 'engagement', sign: 1, moves: { O: 1 } },
  { axis: 'engagement', sign: -1, moves: { O: -1 } },
];

/**
 * The mind as it is at `now`, made sound: stamps that are later than now (the clock was wrong when they were made) are
 * pulled back to now, so nothing waits on a time that has not come; time at an extreme since `seen` is recorded from
 * the curves the moods really followed; drift is applied from it; a thought that has run its course is let go with the
 * mood fading on from where it stood. Settling twice at one moment changes nothing the second time.
 * With no clock (`now` not a number) it only makes the mind sound.
 */
export function settle(mind: Mind, now: number, cfg: MindConfig): Mind {
  const c = sane(cfg);
  const m0 = normalize(mind, isTime(now) ? now : 0);
  if (!isTime(now)) return m0;
  const next: Mind = { ...m0, p: { ...m0.p }, m: { ...m0.m }, extreme: m0.extreme.map((e) => ({ ...e })), drifted: { ...m0.drifted } };

  // 1. time at an extreme since it was last looked at, from the real curves
  const back = now < m0.seen; // the clock went back: what was seen is still what happened
  if (c.drift) {
    for (const axis of AXES) {
      const lo = Math.max(m0.seen, m0.m[axis].at);
      if (!(now > lo)) continue;
      const segs = track(m0, axis, c.T);
      for (const sign of [1, -1] as const) {
        for (const [from, to] of extremeSpans(segs, sign, c.extreme, lo, now)) {
          const prev = [...next.extreme].reverse().find((e) => e.axis === axis && e.sign === sign);
          if (prev && prev.to >= from - 1) prev.to = Math.max(prev.to, to);
          else next.extreme.push({ axis, sign, from, to });
        }
      }
    }
  }
  // what a wrong clock left in the future is cut back
  next.extreme = next.extreme
    .map((e) => ({ ...e, from: Math.min(e.from, now), to: Math.min(e.to, now) }))
    .filter((e) => e.to > e.from);

  // 2. drift, along the timeline: each row fires at the moment it reached driftHours within the window before that
  //    moment, whenever it was looked at; then what is older than the window goes and the newest hundred stay
  if (c.drift) driftAlong(next, m0, c, now);
  next.extreme = next.extreme
    .map((e) => ({ ...e, from: Math.max(e.from, now - c.window) }))
    .filter((e) => e.to > e.from)
    .slice(-MAX_EXTREMES);

  // 3. a thought that has run its course (or that rumination turned off) is let go, the mood fading on from where it stood
  const th = m0.thought;
  if (th) {
    const end = holdEnd(th, c.T);
    if (back) {
      // the hold keeps what was left of it: its anchor moves back with the clock
      next.thought = c.ruminate ? { ...th, since: th.since > m0.seen ? now : th.since + (now - m0.seen) } : null;
    } else if (th.since > now) next.thought = { ...th, since: now };
    else if (!c.ruminate || now >= end) {
      const e = m0.m[th.axis];
      next.m[th.axis] = { v: e.v, at: Math.max(e.at, Math.min(end, now)) };
      next.thought = null;
    } else next.thought = { ...th };
  }

  // 4. nothing is stamped later than now; after a clock that went back, each mood stands where it had faded to
  for (const axis of AXES) {
    if (back) next.m[axis] = { v: valueAt(m0, axis, m0.seen, c.T), at: now };
    else if (next.m[axis].at > now) next.m[axis] = { v: valueAt(m0, axis, now, c.T), at: now };
  }
  for (const t of TRAITS) {
    const d = next.drifted[t];
    if (d !== undefined && d > now) next.drifted[t] = now;
  }
  next.seen = now;
  return next;
}

type Span = Mind['extreme'][number];

/** The sum, over the spans, of what lies in the window ending at t and not after it. */
const heldAt = (spans: Span[], t: number, window: number): number =>
  spans.reduce((sum, e) => sum + Math.max(0, Math.min(e.to, t) - Math.max(e.from, t - window)), 0);

/** The first moment in [lo, now] at which `spans` have `target` within the window ending then, or null. */
function reached(spans: Span[], lo: number, now: number, target: number, window: number): number | null {
  if (lo > now) return null;
  const at = new Set<number>([lo, now]);
  for (const e of spans) for (const x of [e.from, e.to, e.from + window, e.to + window]) if (x > lo && x < now) at.add(x);
  const xs = [...at].sort((a, b) => a - b);
  if (heldAt(spans, xs[0], window) >= target) return xs[0];
  for (let i = 0; i + 1 < xs.length; i++) {
    const s1 = heldAt(spans, xs[i + 1], window);
    if (s1 < target) continue;
    const s0 = heldAt(spans, xs[i], window);
    return Math.round(xs[i] + ((target - s0) / (s1 - s0)) * (xs[i + 1] - xs[i]));
  }
  return null;
}

/** Applies every drift the extremes earned up to `now`, in the order it was earned (a trait once a day, within base +- most). */
function driftAlong(next: Mind, m0: Mind, c: Sane, now: number): void {
  for (let guard = 0; guard < 400; guard++) {
    let best: { t: number, row: (typeof DRIFT)[number], spans: Span[] } | null = null;
    for (const row of DRIFT) {
      const spans = next.extreme.filter((e) => e.axis === row.axis && e.sign === row.sign);
      if (spans.reduce((sum, e) => sum + (e.to - e.from), 0) < c.driftMs) continue;
      const movable = TRAITS.filter((t) => row.moves[t] !== undefined && canMove(next, m0, t, row.moves[t]!, c));
      if (movable.length === 0) continue;
      const unlock = Math.min(...movable.map((t) => (next.drifted[t] === undefined ? -Infinity : next.drifted[t]! + c.every)));
      const t = reached(spans, Math.max(unlock, Math.min(...spans.map((e) => e.from))), now, c.driftMs, c.window);
      if (t !== null && (!best || t < best.t)) best = { t, row, spans };
    }
    if (!best) return;
    const { t, row, spans } = best;
    for (const trait of TRAITS) {
      const step = row.moves[trait];
      const last = next.drifted[trait];
      if (!step || (last !== undefined && t - last < c.every) || !canMove(next, m0, trait, step, c)) continue;
      next.p[trait] = clamp(next.p[trait] + step);
      next.drifted[trait] = t;
    }
    let owed = c.driftMs; // what it took is used up, the oldest first
    for (const e of spans.sort((a, b) => a.from - b.from)) {
      e.from = Math.max(e.from, t - c.window);
      const take = Math.min(owed, Math.max(0, Math.min(e.to, t) - e.from));
      e.from += take;
      owed -= take;
    }
    next.extreme = next.extreme.filter((e) => e.to > e.from);
  }
}

/** Would a step move this trait, and keep it within `most` of its base (or nearer to it than it was)? */
function canMove(next: Mind, m0: Mind, t: Trait, step: number, c: Sane): boolean {
  const to = clamp(next.p[t] + step);
  const away = Math.abs(to - m0.base.p[t]);
  return to !== next.p[t] && (away <= c.most || away < Math.abs(next.p[t] - m0.base.p[t]));
}
