// A daemon's mood: how it fades, what talk does to it, what a person changes by hand. Pure; the caller brings the clock.
import { AXES, TRAITS, UNPLEASANT, clamp, isTime, normalize, oneLine, sane, valueAt } from './curve';
import { settle } from './drift';
import type { Axis, Base, Mind, MindConfig, Trait } from './types';

/** A daemon's mind at `now`, at its base, nothing held. */
export function newMind(base: Base, now: number): Mind {
  const clean = normalize({ base } as Mind, isTime(now) ? now : 0);
  return {
    base: clean.base,
    p: { ...clean.base.p },
    m: Object.fromEntries(AXES.map((a) => [a, { v: clean.base.m[a], at: clean.seen }])) as Mind['m'],
    thought: null,
    extreme: [],
    drifted: {},
    seen: clean.seen,
  };
}

/**
 * Each mood at `now`: in a straight line from where it was stamped to its base over returnHours, held first if it is the
 * subject of a thought. Before its stamp (the clock went back), or with no clock, the value stored. All in -10..10.
 * It does not settle; `settle` is what re-stamps a stamp that is far ahead.
 */
export function moodAt(mind: Mind, now: number, cfg: MindConfig): Record<Axis, number> {
  const n = normalize(mind, isTime(now) ? now : 0);
  const { T } = sane(cfg);
  return Object.fromEntries(AXES.map((a) => [a, valueAt(n, a, now, T)])) as Record<Axis, number>;
}

/** Ends a thought, the axis fading on from where it stands now. The mind must be settled and normal. */
function release(mind: Mind, now: number, T: number): void {
  const th = mind.thought;
  if (!th) return;
  mind.m[th.axis] = { v: valueAt(mind, th.axis, now, T), at: now };
  mind.thought = null;
}

/**
 * What one exchange did: each shift is clamped to -3..3 and times strength, an unpleasant one also times 1 + N/20
 * (N its neuroticism). A mood 6 or more from its base after a shift further out, with a `why`, starts a thought of
 * round((N + 10) / 20 * maxRounds) rounds, holding it for rounds * returnHours; with two at once the furthest from base
 * wins and replaces the one it had. `resolved` ends the thought it had. A mind with no clock is only made sound.
 */
export function push(mind: Mind, shifts: Partial<Record<Axis, number>>, why: string, resolved: boolean, now: number, cfg: MindConfig): Mind {
  const c = sane(cfg);
  const next = settle(mind, now, cfg);
  if (!isTime(now)) return next;
  const N = next.p.N;
  const made: { axis: Axis, v: number, d: number }[] = [];
  for (const axis of AXES) {
    const raw = (shifts as Record<string, unknown> | null | undefined)?.[axis];
    if (typeof raw !== 'number' || Number.isNaN(raw)) continue;
    let d = clamp(raw, 0, -3, 3) * c.strength;
    if (UNPLEASANT.has(axis) ? d > 0 : d < 0) d *= 1 + N / 20;
    if (d !== 0) made.push({ axis, v: clamp(valueAt(next, axis, now, c.T) + d), d });
  }
  // the thought it starts: a mood pushed further out and now 6 or more from base; of two, the furthest
  const line = oneLine(why);
  const rounds = Math.round(((N + 10) / 20) * c.maxRounds);
  let cause: { axis: Axis, dev: number } | null = null;
  if (!resolved && c.ruminate && line && rounds >= 1) {
    for (const x of made) {
      const dev = x.v - next.base.m[x.axis];
      if (Math.abs(dev) >= 6 && Math.sign(dev) === Math.sign(x.d) && (!cause || Math.abs(dev) > Math.abs(cause.dev))) cause = { axis: x.axis, dev };
    }
  }
  // comforting what a thought is about to within 2 of base, or past it, ends the thought: the mood fades on from the push
  const held = next.thought && made.find((x) => x.axis === next.thought!.axis);
  if (held && next.thought) {
    const was = valueAt(next, next.thought.axis, now, c.T) - next.base.m[next.thought.axis];
    const is = held.v - next.base.m[next.thought.axis];
    if (Math.abs(is) < 2 || Math.sign(is) !== Math.sign(was)) next.thought = null;
  }
  if (resolved || cause) release(next, now, c.T); // the old thought ends, its axis fading on from here
  for (const x of made) next.m[x.axis] = { v: x.v, at: now };
  if (cause) next.thought = { axis: cause.axis, why: line, rounds, since: now };
  return next;
}

export type Change = { p?: Partial<Record<Trait, number>>, m?: Partial<Record<Axis, number>> };

/**
 * Change its nature by hand (Settings > Mind, its base values): what it is and feels now stays, and fades on to the new
 * base from now. Values are clamped; what is not a number is left alone.
 */
export function setBase(mind: Mind, change: Change, now: number, cfg: MindConfig): Mind {
  const next = settle(mind, now, cfg);
  if (!isTime(now)) return next;
  const held = moodAt(next, now, cfg);
  for (const a of AXES) if (!(next.thought?.axis === a)) next.m[a] = { v: held[a], at: now };
  for (const t of TRAITS) if (typeof change?.p?.[t] === 'number' && !Number.isNaN(change.p[t])) next.base.p[t] = clamp(change.p[t]);
  for (const a of AXES) if (typeof change?.m?.[a] === 'number' && !Number.isNaN(change.m[a])) next.base.m[a] = clamp(change.m[a]);
  const th = next.thought;
  if (th && Math.abs(valueAt(next, th.axis, now, sane(cfg).T) - next.base.m[th.axis]) < 2) release(next, now, sane(cfg).T);
  return next;
}

/**
 * The mind on a nature that has become this one, though nobody changed it by hand. A mood whose base moved fades to the new one from
 * where it stands now. A trait whose base moved goes with it, keeping what drift had added, within the limit; but not one of `set`,
 * which were set by hand. Everything else is left alone.
 */
export function rebase(mind: Mind, base: Base, set: readonly Trait[], now: number, cfg: MindConfig): Mind {
  const c = sane(cfg);
  const next = settle(mind, now, cfg);
  if (!isTime(now)) return next;
  for (const t of TRAITS) {
    const was = next.base.p[t];
    if (was === base.p[t]) continue;
    if (!set.includes(t)) next.p[t] = clamp(base.p[t] + clamp(next.p[t] - was, 0, -c.most, c.most));
    next.base.p[t] = base.p[t];
  }
  for (const a of AXES) {
    if (next.base.m[a] === base.m[a]) continue;
    if (next.thought?.axis !== a) next.m[a] = { v: valueAt(next, a, now, c.T), at: now };
    next.base.m[a] = base.m[a];
  }
  const th = next.thought;
  if (th && Math.abs(valueAt(next, th.axis, now, c.T) - next.base.m[th.axis]) < 2) release(next, now, c.T);
  return next;
}

/**
 * Change what it is or feels now by hand (Settings > Mind's sliders): a mood is that value from now on and fades from
 * there; setting the mood a thought is about ends the thought. Values are clamped; what is not a number is left alone.
 */
export function setValues(mind: Mind, change: Change, now: number, cfg: MindConfig): Mind {
  const c = sane(cfg);
  const next = settle(mind, now, cfg);
  if (!isTime(now)) return next;
  for (const t of TRAITS) if (typeof change?.p?.[t] === 'number' && !Number.isNaN(change.p[t])) next.p[t] = clamp(change.p[t]);
  for (const a of AXES) {
    const v = change?.m?.[a];
    if (typeof v !== 'number' || Number.isNaN(v)) continue;
    if (next.thought?.axis === a) release(next, now, c.T);
    next.m[a] = { v: clamp(v), at: now };
  }
  return next;
}
