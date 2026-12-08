import { describe, expect, it } from 'vitest';
import { moodAt, newMind, push, setBase, setValues } from './mood';
import { settle } from './drift';
import { DEFAULT_MIND, type Axis, type Base, type Mind } from './types';

const H = 3_600_000;
const AXES: Axis[] = ['glad', 'mad', 'sad', 'afraid', 'companionship', 'belonging', 'engagement', 'excitement'];
const ZERO: Base = {
  p: { O: 0, C: 0, E: 0, A: 0, N: 0 },
  m: { glad: 0, mad: 0, sad: 0, afraid: 0, companionship: 0, belonging: 0, engagement: 0, excitement: 0 },
};
const cfg = DEFAULT_MIND;
const calm = (): Mind => newMind(ZERO, 0);
/** The mind with one axis at `v` since `at`. */
const at = (axis: Axis, v: number, when = 0, mind = calm()): Mind => ({ ...mind, m: { ...mind.m, [axis]: { v, at: when } } });
const withN = (n: number, mind = calm()): Mind => ({ ...mind, p: { ...mind.p, N: n } });
const inRange = (mood: Record<Axis, number>) => AXES.forEach((a) => { expect(mood[a]).toBeGreaterThanOrEqual(-10); expect(mood[a]).toBeLessThanOrEqual(10); expect(Number.isFinite(mood[a])).toBe(true); });

describe('newMind', () => {
  it('starts at its base, nothing held, nothing seen', () => {
    const base: Base = { p: { O: 4, C: 2, E: 2, A: 3, N: 2 }, m: { ...ZERO.m, glad: -1, afraid: 1 } };
    const m = newMind(base, 500);
    expect(m.p).toEqual(base.p);
    expect(m.m.glad).toEqual({ v: -1, at: 500 });
    expect(moodAt(m, 9 * H, cfg).afraid).toBe(1);
    expect(m.thought).toBeNull();
    expect(m.extreme).toEqual([]);
    expect(m.drifted).toEqual({});
    expect(m.seen).toBe(500);
    base.p.O = 9;
    expect(m.base.p.O).toBe(4); // a copy
  });
});

describe('moodAt', () => {
  it('fades in a straight line to base over four hours', () => {
    const m = at('sad', 8);
    expect(moodAt(m, 0, cfg).sad).toBe(8);
    expect(moodAt(m, 2 * H, cfg).sad).toBeCloseTo(4);
    expect(moodAt(m, 4 * H, cfg).sad).toBeCloseTo(0);
    expect(moodAt(m, 40 * H, cfg).sad).toBe(0);
  });
  it('fades toward a base that is not zero, from either side', () => {
    const base = { ...ZERO, m: { ...ZERO.m, glad: 2 } };
    expect(moodAt(at('glad', 10, 0, newMind(base, 0)), 2 * H, cfg).glad).toBeCloseTo(6);
    expect(moodAt(at('glad', -6, 0, newMind(base, 0)), 2 * H, cfg).glad).toBeCloseTo(-2);
  });
  it('follows returnHours', () => {
    expect(moodAt(at('sad', 8), 2 * H, { ...cfg, returnHours: 8 }).sad).toBeCloseTo(6);
  });
  it('now before at gives the stored value, and never throws', () => {
    const m = at('mad', 7, 100 * H);
    expect(moodAt(m, 5 * H, cfg).mad).toBe(7);
    expect(moodAt(m, -1e15, cfg).mad).toBe(7);
    expect(moodAt(m, NaN, cfg).mad).toBe(7);
  });
  it('holds a thought for rounds times the return time, then fades', () => {
    const m: Mind = { ...at('afraid', 9), thought: { axis: 'afraid', why: 'x', rounds: 3, since: 0 } };
    expect(moodAt(m, 11 * H, cfg).afraid).toBe(9);
    expect(moodAt(m, 14 * H, cfg).afraid).toBeCloseTo(4.5);
    expect(moodAt(m, 16 * H, cfg).afraid).toBeCloseTo(0);
    expect(moodAt(m, 11 * H, cfg).sad).toBe(0); // other axes are not held
  });
  it('survives a damaged store: NaN, out of range, a missing axis, a missing trait', () => {
    const bad = {
      base: { p: { O: 99 }, m: { glad: NaN } },
      p: { O: -50, C: NaN },
      m: { glad: { v: NaN, at: NaN }, mad: { v: 1e9, at: 0 }, sad: { v: -1e9, at: NaN } },
      thought: { axis: 'nope', why: 5, rounds: NaN, since: 'x' },
      extreme: [{ axis: 'zzz' }, null],
      drifted: { N: 'soon' },
      seen: 'never',
    } as unknown as Mind;
    for (const now of [0, 3 * H, -5 * H, NaN, Infinity]) inRange(moodAt(bad, now, cfg));
    expect(moodAt({} as Mind, H, cfg).glad).toBe(0);
    inRange(moodAt(bad, H, { ...DEFAULT_MIND, strength: NaN, returnHours: 0, ruminate: true, maxRounds: -3, drift: true, driftHours: NaN, driftMost: NaN }));
  });
  it('does not change what it is given', () => {
    const m = { ...at('sad', 8), thought: { axis: 'sad' as Axis, why: 'a', rounds: 2, since: 0 } };
    const before = JSON.stringify(m);
    moodAt(m, 9 * H, cfg);
    expect(JSON.stringify(m)).toBe(before);
  });
});

describe('push', () => {
  it('moves an axis from where it is now and stamps it', () => {
    const m = push(at('glad', 4), { glad: 2 }, '', false, 2 * H, cfg);
    expect(m.m.glad.v).toBeCloseTo(2 + 2); // 4 faded to 2, then +2
    expect(m.m.glad.at).toBe(2 * H);
  });
  it('clamps each shift to -3..3 and multiplies by strength', () => {
    expect(push(calm(), { glad: 99 }, '', false, 0, cfg).m.glad.v).toBe(3);
    expect(push(calm(), { glad: -99 }, '', false, 0, cfg).m.glad.v).toBe(-3);
    expect(push(calm(), { engagement: 2 }, '', false, 0, { ...cfg, strength: 1.5 }).m.engagement.v).toBeCloseTo(3);
    expect(push(calm(), { engagement: 2 }, '', false, 0, { ...cfg, strength: 0 }).m.engagement.v).toBe(0);
  });
  it('an unpleasant shift (mad, sad, afraid up; the others down) is times 1 + N/20; a pleasant one is not', () => {
    const n10 = withN(10);
    expect(push(n10, { afraid: 2 }, '', false, 0, cfg).m.afraid.v).toBeCloseTo(3);
    expect(push(n10, { glad: -2 }, '', false, 0, cfg).m.glad.v).toBeCloseTo(-3);
    expect(push(n10, { belonging: -2 }, '', false, 0, cfg).m.belonging.v).toBeCloseTo(-3);
    expect(push(n10, { afraid: -2 }, '', false, 0, cfg).m.afraid.v).toBeCloseTo(-2);
    expect(push(n10, { glad: 2 }, '', false, 0, cfg).m.glad.v).toBeCloseTo(2);
    expect(push(withN(-10), { sad: 2 }, '', false, 0, cfg).m.sad.v).toBeCloseTo(1);
    expect(push(withN(0), { sad: 2 }, '', false, 0, cfg).m.sad.v).toBeCloseTo(2);
  });
  it('keeps everything in -10..10 whatever it is told', () => {
    let m = withN(10);
    const junk = { glad: 1e9, mad: -1e9, sad: NaN, afraid: Infinity, companionship: -Infinity, bogus: 5, belonging: '3' } as unknown as Partial<Record<Axis, number>>;
    for (let i = 0; i < 20; i++) {
      m = push(m, junk, 'a long enough reason', false, i * H, cfg);
      inRange(moodAt(m, i * H, cfg));
      for (const a of AXES) { expect(m.m[a].v).toBeGreaterThanOrEqual(-10); expect(m.m[a].v).toBeLessThanOrEqual(10); }
    }
    expect(m.m.sad.v).toBe(0); // NaN is no shift
    expect(m.m.belonging.v).toBe(0); // a string is no shift
    expect((m.m as Record<string, unknown>).bogus).toBeUndefined();
  });
  it('a push on one axis does not restart another', () => {
    const m = push(at('sad', 6), { glad: 3 }, '', false, 2 * H, cfg);
    expect(m.m.sad.at).toBe(0);
    expect(moodAt(m, 2 * H, cfg).sad).toBeCloseTo(3);
    expect(moodAt(m, 4 * H, cfg).sad).toBeCloseTo(0);
  });
  it('does not change what it is given', () => {
    const m = at('sad', 6);
    const before = JSON.stringify(m);
    push(m, { sad: 3 }, 'why', false, H, cfg);
    expect(JSON.stringify(m)).toBe(before);
  });
  it('takes a shift on a damaged or empty mind', () => {
    inRange(moodAt(push({} as Mind, { glad: 3 }, 'x', false, H, cfg), H, cfg));
    expect(push({} as Mind, { glad: 3 }, '', false, H, cfg).m.glad.v).toBe(3);
    expect(push(calm(), { glad: 3 }, '', false, NaN, cfg).m.glad.v).toBe(0); // no clock, no change
  });
});

describe('rumination', () => {
  it('N = 10 holds a thought 12 hours and is at base by 16', () => {
    const m = push(at('afraid', 5, 0, withN(10)), { afraid: 3 }, 'the dark corridor', false, 0, cfg);
    expect(m.thought).toEqual({ axis: 'afraid', why: 'the dark corridor', rounds: 3, since: 0 });
    const v = m.m.afraid.v;
    expect(v).toBeCloseTo(9.5);
    expect(moodAt(m, 12 * H - 1, cfg).afraid).toBeCloseTo(v);
    expect(moodAt(m, 14 * H, cfg).afraid).toBeCloseTo(v / 2);
    expect(moodAt(m, 16 * H, cfg).afraid).toBeCloseTo(0);
  });
  it('rounds are round((N + 10) / 20 * maxRounds): N = 0 holds 8 hours; maxRounds is the ceiling', () => {
    const strong = at('sad', 8);
    const a = push(strong, { sad: 1 }, 'a loss', false, 0, cfg);
    expect(a.thought?.rounds).toBe(2);
    expect(moodAt(a, 8 * H - 1, cfg).sad).toBeCloseTo(a.m.sad.v);
    expect(moodAt(a, 10 * H, cfg).sad).toBeCloseTo(a.m.sad.v / 2);
    expect(push(withN(10, strong), { sad: 1 }, 'a loss', false, 0, { ...cfg, maxRounds: 5 }).thought?.rounds).toBe(5);
  });
  it('N = -10 never ruminates', () => {
    const m = push(at('afraid', 9, 0, withN(-10)), { afraid: 3 }, 'a reason', false, 0, cfg);
    expect(m.thought).toBeNull();
    expect(moodAt(m, 4 * H, cfg).afraid).toBeCloseTo(0);
  });
  it('needs a push of 6 or more from base', () => {
    const three = at('sad', 3, 0, withN(0));
    expect(push(three, { sad: 2 }, 'why', false, 0, cfg).thought).toBeNull(); // 5
    expect(push(three, { sad: 3 }, 'why', false, 0, cfg).thought?.axis).toBe('sad'); // 6
    expect(push(calm(), { sad: 3 }, 'why', false, 0, cfg).thought).toBeNull();
  });
  it('a pleasant extreme ruminates too, and the far end counts (6 or more from base, either way)', () => {
    const up = push(at('glad', 5, 0, withN(10)), { glad: 3 }, 'good news', false, 0, cfg);
    expect(up.thought?.axis).toBe('glad');
    expect(up.m.glad.v).toBeCloseTo(8);
    const down = push(at('glad', -5, 0, withN(10)), { glad: -3 }, 'cold shoulder', false, 0, cfg);
    expect(down.thought?.axis).toBe('glad');
    expect(down.m.glad.v).toBeCloseTo(-9.5);
  });
  it('a push that does not move it further out starts no thought', () => {
    const m = push(at('sad', 9, 0, withN(10)), { sad: -2 }, 'comfort', false, 0, cfg);
    expect(m.thought).toBeNull();
  });
  it('without a why, or with rumination off, or maxRounds 0, no thought', () => {
    const m = at('afraid', 9, 0, withN(10));
    expect(push(m, { afraid: 3 }, '', false, 0, cfg).thought).toBeNull();
    expect(push(m, { afraid: 3 }, '  \n ', false, 0, cfg).thought).toBeNull();
    expect(push(m, { afraid: 3 }, 'why', false, 0, { ...cfg, ruminate: false }).thought).toBeNull();
    expect(push(m, { afraid: 3 }, 'why', false, 0, { ...cfg, maxRounds: 0 }).thought).toBeNull();
    expect(push(m, { afraid: 3 }, 'why', true, 0, cfg).thought).toBeNull(); // resolved starts none
  });
  it('the why is one line and bounded', () => {
    const m = push(at('afraid', 9, 0, withN(10)), { afraid: 3 }, `it said\n\n   "the door"\t${'x'.repeat(1000)}`, false, 0, cfg);
    expect(m.thought!.why).not.toMatch(/[\n\t]/);
    expect(m.thought!.why.length).toBeLessThanOrEqual(120);
    expect(m.thought!.why.startsWith("it said 'the door' xxx")).toBe(true);
  });
  it('resolved ends a thought, and the axis fades from then', () => {
    const held = push(at('afraid', 5, 0, withN(10)), { afraid: 3 }, 'the corridor', false, 0, cfg);
    const m = push(held, {}, '', true, 2 * H, cfg);
    expect(m.thought).toBeNull();
    expect(moodAt(m, 2 * H, cfg).afraid).toBeCloseTo(held.m.afraid.v); // no jump
    expect(moodAt(m, 4 * H, cfg).afraid).toBeCloseTo(held.m.afraid.v / 2);
    expect(moodAt(m, 6 * H, cfg).afraid).toBeCloseTo(0);
  });
  it('a thought on another axis replaces the old; the old axis fades from then, with no jump', () => {
    const first = push(at('afraid', 5, 0, withN(10)), { afraid: 3 }, 'the corridor', false, 0, cfg);
    const second = push(at('sad', 5, 0, first), { sad: 3 }, 'the letter', false, 2 * H, cfg);
    expect(second.thought?.axis).toBe('sad');
    expect(moodAt(second, 2 * H, cfg).afraid).toBeCloseTo(first.m.afraid.v);
    expect(moodAt(second, 4 * H, cfg).afraid).toBeCloseTo(first.m.afraid.v / 2);
  });
  it('with two at once, the one furthest from base wins', () => {
    const m = push(at('sad', 5, 0, at('afraid', 5, 0, withN(10))), { sad: 1, afraid: 3 }, 'both', false, 0, cfg);
    expect(m.thought?.axis).toBe('afraid');
  });
  it('a push on a held axis keeps the hold running from the thought, not from the push', () => {
    const held = push(at('afraid', 5, 0, withN(10)), { afraid: 3 }, 'the corridor', false, 0, cfg);
    const m = push(held, { afraid: -1 }, '', false, 6 * H, cfg);
    expect(m.thought?.since).toBe(0);
    expect(moodAt(m, 12 * H - 1, cfg).afraid).toBeCloseTo(m.m.afraid.v);
    expect(moodAt(m, 16 * H, cfg).afraid).toBeCloseTo(0);
  });
  it('settle ends a thought once it has run its course, with no jump, and rumination turned off lets go at once', () => {
    const held = push(at('afraid', 5, 0, withN(10)), { afraid: 3 }, 'the corridor', false, 0, cfg);
    const s = settle(held, 14 * H, cfg);
    expect(s.thought).toBeNull();
    expect(moodAt(s, 14 * H, cfg).afraid).toBeCloseTo(held.m.afraid.v / 2);
    expect(moodAt(s, 16 * H, cfg).afraid).toBeCloseTo(0);
    const off = settle(held, 5 * H, { ...cfg, ruminate: false });
    expect(off.thought).toBeNull();
    expect(moodAt(off, 5 * H, cfg).afraid).toBeCloseTo(held.m.afraid.v);
    expect(moodAt(off, 9 * H, cfg).afraid).toBeCloseTo(0);
  });
});

describe('a clock that goes back or is wrong', () => {
  it('a mood whose at is far in the future is stored until settle, then fades from now and is never trapped', () => {
    const m = at('sad', 8, 1000 * H);
    expect(moodAt(m, 10 * H, cfg).sad).toBe(8);
    const s = settle(m, 10 * H, cfg);
    expect(s.m.sad).toEqual({ v: 8, at: 10 * H });
    expect(moodAt(s, 10 * H, cfg).sad).toBe(8); // no jump
    expect(moodAt(s, 12 * H, cfg).sad).toBeCloseTo(4);
    expect(moodAt(s, 14 * H, cfg).sad).toBeCloseTo(0);
  });
  it('push settles first, so a wrong clock before it does not freeze the mood after', () => {
    const m = push(at('sad', 8, 1000 * H), { glad: 1 }, '', false, 10 * H, cfg);
    expect(m.m.sad.at).toBe(10 * H);
    expect(moodAt(m, 14 * H, cfg).sad).toBeCloseTo(0);
  });
  it('a thought whose since is in the future is pulled back to now', () => {
    const m: Mind = { ...at('afraid', 9), thought: { axis: 'afraid', why: 'x', rounds: 3, since: 500 * H } };
    const s = settle(m, 10 * H, cfg);
    expect(s.thought?.since).toBe(10 * H);
    expect(moodAt(s, 10 * H, cfg).afraid).toBe(9);
    expect(moodAt(s, 22 * H + 4 * H, cfg).afraid).toBeCloseTo(0);
  });
  it('seen in the future is pulled back too', () => {
    expect(settle({ ...calm(), seen: 900 * H }, 10 * H, cfg).seen).toBe(10 * H);
  });
  it('going back a day and forward again never moves a mood outside -10..10 or makes it jump up', () => {
    let m = push(calm(), { afraid: 3 }, '', false, 100 * H, cfg);
    let last = moodAt(m, 100 * H, cfg).afraid;
    for (const t of [99 * H, 80 * H, 76 * H, 100 * H, 101 * H, 110 * H]) {
      m = settle(m, t, cfg);
      const v = moodAt(m, t, cfg).afraid;
      expect(v).toBeLessThanOrEqual(last + 1e-9);
      expect(v).toBeGreaterThanOrEqual(0);
      last = v;
    }
  });
});

describe('a clock that goes back after the mood has faded', () => {
  it('does not bring back what had faded: the clock back to before at, or to after it', () => {
    const T = 100 * H;
    const faded = settle(at('glad', 9, T), T + 4 * H, cfg);
    expect(moodAt(faded, T + 4 * H, cfg).glad).toBeCloseTo(0);
    const before = settle(faded, T - H, cfg);
    expect(moodAt(before, T - H, cfg).glad).toBeCloseTo(0);
    expect(moodAt(before, T + 2 * H, cfg).glad).toBeCloseTo(0);
    const after = settle(faded, T + H, cfg);
    expect(moodAt(after, T + H, cfg).glad).toBeCloseTo(0);
    expect(moodAt(after, T + 3 * H, cfg).glad).toBeCloseTo(0);
  });
  it('a half-faded mood keeps its place: it does not rewind, and fades on from there', () => {
    const half = settle(at('glad', 8, 0), 2 * H, cfg); // 4 now
    const back = settle(half, H, cfg);
    expect(moodAt(back, H, cfg).glad).toBeCloseTo(4);
    expect(moodAt(back, 2 * H, cfg).glad).toBeCloseTo(3);
    expect(moodAt(back, 5 * H, cfg).glad).toBeCloseTo(0);
  });
  it('a live thought keeps what is left of its hold', () => {
    const held = push(at('afraid', 5, 0, withN(10)), { afraid: 3 }, 'the corridor', false, 0, cfg); // holds to hour 12
    const seen = settle(held, 6 * H, cfg);
    const back = settle(seen, 2 * H, cfg); // six hours of hold were left
    expect(back.thought).not.toBeNull();
    expect(moodAt(back, 2 * H + 5.9 * H, cfg).afraid).toBeCloseTo(held.m.afraid.v);
    expect(moodAt(back, 2 * H + 6 * H + 4 * H, cfg).afraid).toBeCloseTo(0);
  });
  it('stretches and drift stamps that are now in the future are cut back', () => {
    const m: Mind = { ...at('afraid', 9), thought: { axis: 'afraid', why: 'x', rounds: 10, since: 0 } };
    const seen = settle(m, 30 * H, { ...cfg, returnHours: 100 });
    const back = settle(seen, 3 * H, { ...cfg, returnHours: 100 });
    for (const e of back.extreme) expect(e.to).toBeLessThanOrEqual(3 * H);
    for (const t of Object.values(back.drifted)) expect(t).toBeLessThanOrEqual(3 * H);
  });
});

describe('a thought does not outlive its mood', () => {
  const lonely = () => push(at('companionship', -6, 0, withN(10)), { companionship: -3 }, 'left alone', false, 0, cfg);
  it('comforting its axis to within 2 of base ends it, and the mood fades on from there', () => {
    expect(lonely().thought?.axis).toBe('companionship');
    const m = push(lonely(), { companionship: 3 }, '', false, H, { ...cfg, strength: 3 }); // -10 -> -1
    expect(m.thought).toBeNull();
    expect(moodAt(m, H, cfg).companionship).toBeCloseTo(-1);
    expect(moodAt(m, 3 * H, cfg).companionship).toBeCloseTo(-0.5);
  });
  it('so does crossing base', () => {
    const m = push(lonely(), { companionship: 3 }, '', false, H, { ...cfg, strength: 5 }); // -10 -> +5
    expect(m.thought).toBeNull();
    expect(moodAt(m, H, cfg).companionship).toBeCloseTo(5);
    expect(moodAt(m, 5 * H, cfg).companionship).toBeCloseTo(0);
  });
  it('a lesser comfort keeps it, and the hold runs on', () => {
    const m = push(lonely(), { companionship: 3 }, '', false, H, cfg); // -10 -> -7
    expect(m.thought?.axis).toBe('companionship');
    expect(moodAt(m, 11 * H, cfg).companionship).toBeCloseTo(-7);
  });
  it('a hand-set base that puts the mood near it ends it too', () => {
    const m = setBase(lonely(), { m: { companionship: -9 } }, H, cfg);
    expect(m.thought).toBeNull();
  });
});

describe('setBase and setValues', () => {
  it('setBase changes the nature and keeps what it feels now, which then fades to the new base', () => {
    const m = setBase(at('glad', 6), { m: { glad: 2 }, p: { O: 5, N: 99 } }, 2 * H, cfg);
    expect(m.base.m.glad).toBe(2);
    expect(m.base.p.O).toBe(5);
    expect(m.base.p.N).toBe(10); // clamped
    expect(moodAt(m, 2 * H, cfg).glad).toBeCloseTo(3); // 6 faded halfway to 0, no jump
    expect(moodAt(m, 40 * H, cfg).glad).toBe(2);
    expect(m.p.O).toBe(0); // what it is now is not touched
  });
  it('setValues sets what it is now: traits at once, a mood from now, and ends a thought on that axis', () => {
    const held: Mind = { ...at('afraid', 9), thought: { axis: 'afraid', why: 'x', rounds: 3, since: 0 } };
    const m = setValues(held, { p: { E: 7, C: NaN }, m: { afraid: 3, sad: -99 } }, H, cfg);
    expect(m.p.E).toBe(7);
    expect(m.p.C).toBe(0);
    expect(m.thought).toBeNull();
    expect(moodAt(m, H, cfg).afraid).toBe(3);
    expect(moodAt(m, 3 * H, cfg).afraid).toBeCloseTo(1.5);
    expect(moodAt(m, H, cfg).sad).toBe(-10);
  });
  it('setValues on another axis leaves the thought', () => {
    const held: Mind = { ...at('afraid', 9), thought: { axis: 'afraid', why: 'x', rounds: 3, since: 0 } };
    expect(setValues(held, { m: { glad: 3 } }, H, cfg).thought?.axis).toBe('afraid');
  });
  it('do not change what they are given', () => {
    const m = at('glad', 6);
    const before = JSON.stringify(m);
    setBase(m, { m: { glad: 2 } }, H, cfg);
    setValues(m, { m: { glad: 2 } }, H, cfg);
    expect(JSON.stringify(m)).toBe(before);
  });
});
