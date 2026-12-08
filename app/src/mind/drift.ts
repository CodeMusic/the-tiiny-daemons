// settle: what a mind did while nobody was looking. Extremes since `seen`, drift from them, a thought that ended.
import {
  AXES, DAY, DRIFT_WINDOW, MAX_EXTREMES, TRAITS, clamp, extremeSpans, holdEnd, isTime, normalize, sane, track, valueAt,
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
 * pulled back to now, so nothing waits on a time that has not come; time at 8 or beyond since `seen` is recorded from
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
  const cutoff = now - DRIFT_WINDOW;
  if (c.drift) {
    for (const axis of AXES) {
      const lo = Math.max(m0.seen, m0.m[axis].at);
      if (!(now > lo)) continue;
      const segs = track(m0, axis, c.T);
      for (const sign of [1, -1] as const) {
        for (const [from, to] of extremeSpans(segs, sign, lo, now)) {
          const prev = [...next.extreme].reverse().find((e) => e.axis === axis && e.sign === sign);
          if (prev && prev.to >= from - 1) prev.to = Math.max(prev.to, to);
          else next.extreme.push({ axis, sign, from, to });
        }
      }
    }
  }
  // what a wrong clock left in the future is cut back; what is older than the window goes; the newest hundred stay
  next.extreme = next.extreme
    .map((e) => ({ ...e, from: Math.max(Math.min(e.from, now), cutoff), to: Math.min(e.to, now) }))
    .filter((e) => e.to > e.from)
    .slice(-MAX_EXTREMES);

  // 2. drift from what has been held
  if (c.drift) {
    for (const row of DRIFT) {
      const mine = next.extreme.filter((e) => e.axis === row.axis && e.sign === row.sign).sort((a, b) => a.from - b.from);
      if (mine.reduce((sum, e) => sum + (e.to - e.from), 0) < c.driftMs) continue;
      let did = false;
      for (const t of TRAITS) {
        const step = row.moves[t];
        if (!step) continue;
        const last = next.drifted[t];
        if (last !== undefined && now - last < DAY) continue; // once a day
        const base = m0.base.p[t];
        const to = clamp(next.p[t] + step);
        const near = Math.abs(to - base) <= c.most || Math.abs(to - base) < Math.abs(next.p[t] - base); // never past base +- most
        if (to === next.p[t] || !near) continue;
        next.p[t] = to;
        next.drifted[t] = now;
        did = true;
      }
      if (!did) continue; // it waits, and counts, until a trait can move
      let owed = c.driftMs;
      for (const e of mine) {
        const take = Math.min(owed, e.to - e.from);
        e.from += take;
        owed -= take;
      }
      next.extreme = next.extreme.filter((e) => e.to > e.from);
    }
  }

  // 3. a thought that has run its course (or that rumination turned off) is let go, the mood fading on from where it stood
  const th = m0.thought;
  if (th) {
    const end = holdEnd(th, c.T);
    if (th.since > now) next.thought = { ...th, since: now };
    else if (!c.ruminate || now >= end) {
      const e = m0.m[th.axis];
      next.m[th.axis] = { v: e.v, at: Math.max(e.at, Math.min(end, now)) };
      next.thought = null;
    } else next.thought = { ...th };
  }

  // 4. nothing is stamped later than now
  for (const axis of AXES) {
    const e = next.m[axis];
    if (e.at > now) next.m[axis] = { v: valueAt(m0, axis, now, c.T), at: now };
  }
  for (const t of TRAITS) {
    const d = next.drifted[t];
    if (d !== undefined && d > now) next.drifted[t] = now;
  }
  next.seen = now;
  return next;
}
