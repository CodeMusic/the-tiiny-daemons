import { describe, expect, it } from 'vitest';
import { moodAt, newMind, push, setValues } from './mood';
import { settle } from './drift';
import { DEFAULT_MIND, type Axis, type Base, type Mind, type MindConfig, type Trait } from './types';

const H = 3_600_000;
const D = 24 * H;
const ZERO: Base = {
  p: { O: 0, C: 0, E: 0, A: 0, N: 0 },
  m: { glad: 0, mad: 0, sad: 0, afraid: 0, companionship: 0, belonging: 0, engagement: 0, excitement: 0 },
};
/** Thoughts of up to 10 rounds of 100 hours: an axis can be held at one value for 1000 hours. */
const LONG = { ...DEFAULT_MIND, returnHours: 100, maxRounds: 10 };
/** A daemon whose `axis` is held at `v` from time 0 for 1000 hours. */
const held = (axis: Axis, v: number, mind = newMind(ZERO, 0)): Mind => ({
  ...mind,
  m: { ...mind.m, [axis]: { v, at: 0 } },
  thought: { axis, why: 'x', rounds: 10, since: 0 },
});

type Row = [Axis, 1 | -1, Partial<Record<Trait, number>>];
/** The spec's drift table, both ends. */
const ROWS: Row[] = [
  ['afraid', 1, { N: 1, E: -1 }], ['afraid', -1, { N: -1, E: 1 }],
  ['excitement', 1, { E: 1 }], ['excitement', -1, { E: -1 }],
  ['mad', 1, { A: -1 }], ['mad', -1, { A: 1 }],
  ['companionship', 1, { A: 1 }], ['companionship', -1, { A: -1 }],
  ['belonging', 1, { A: 1 }], ['belonging', -1, { A: -1 }],
  ['sad', 1, { N: 1 }], ['sad', -1, { N: -1 }],
  ['glad', 1, { N: -1 }], ['glad', -1, { N: 1 }],
  ['engagement', 1, { O: 1 }], ['engagement', -1, { O: -1 }],
];
const traits: Trait[] = ['O', 'C', 'E', 'A', 'N'];
const moved = (m: Mind): Partial<Record<Trait, number>> =>
  Object.fromEntries(traits.filter((t) => m.p[t] !== 0).map((t) => [t, m.p[t]]));

describe('drift: extremes held 6 hours in 3 days move a trait one point', () => {
  for (const [axis, sign, want] of ROWS) {
    it(`${axis} ${sign > 0 ? 'high' : 'low'} -> ${JSON.stringify(want)}`, () => {
      const m = held(axis, 9 * sign);
      expect(moved(settle(m, 5.9 * H, LONG))).toEqual({}); // not yet six hours
      expect(moved(settle(m, 6 * H, LONG))).toEqual(want);
    });
  }

  it('fear held at 9 for six hours gives N +1 and E -1', () => {
    const s = settle(held('afraid', 9), 6 * H, LONG);
    expect(s.p.N).toBe(1);
    expect(s.p.E).toBe(-1);
  });

  it('counts 8 as the edge, either way, and not 7.9', () => {
    expect(settle(held('sad', 8), 7 * H, LONG).p.N).toBe(1);
    expect(settle(held('sad', -8), 7 * H, LONG).p.N).toBe(-1);
    expect(moved(settle(held('sad', 7.9), 20 * H, LONG))).toEqual({});
  });

  it('is worked out from what the curves really were, with the app closed all that time', () => {
    const s = settle(held('afraid', 9), 30 * H, LONG); // never looked in between
    expect(s.p.N).toBe(2); // at hour 6 and at hour 30 (a day later), not five times
  });

  it('counts a fade only for the part of it at 8 or beyond', () => {
    const m = newMind(ZERO, 0);
    const fading = { ...m, m: { ...m.m, afraid: { v: 10, at: 0 } } };
    const s = settle(fading, 24 * H, DEFAULT_MIND); // 10 -> 0 over 4 hours: 8 or beyond for 48 minutes
    expect(moved(s)).toEqual({});
    expect(s.extreme).toEqual([{ axis: 'afraid', sign: 1, from: 0, to: 2_880_000 }]);
  });

  it('a held thought counts, then its fade, as one stretch', () => {
    const m: Mind = { ...newMind(ZERO, 0), m: { ...newMind(ZERO, 0).m, afraid: { v: 10, at: 0 } }, thought: { axis: 'afraid', why: 'x', rounds: 1, since: 0 } };
    const s = settle(m, 20 * H, DEFAULT_MIND); // held 4h, then 48 minutes of fade at 8 or beyond
    expect(s.extreme).toEqual([{ axis: 'afraid', sign: 1, from: 0, to: 4 * H + 2_880_000 }]);
  });

  it('adds up over several looks, not only at one', () => {
    let m = held('afraid', 9);
    for (const t of [2, 4, 5.5]) m = settle(m, t * H, LONG);
    expect(m.p.N).toBe(0);
    expect(m.extreme).toEqual([{ axis: 'afraid', sign: 1, from: 0, to: 5.5 * H }]); // one stretch, not three
    m = settle(m, 6 * H, LONG);
    expect(m.p.N).toBe(1);
  });

  it('is once in 24 hours for a trait', () => {
    let m = settle(held('afraid', 9), 7 * H, LONG);
    expect(m.p.N).toBe(1);
    m = settle(m, 13 * H, LONG); // six more hours of it, but too soon
    expect(m.p.N).toBe(1);
    expect(m.p.E).toBe(-1);
    m = settle(m, 29.9 * H, LONG);
    expect(m.p.N).toBe(1);
    m = settle(m, 31 * H, LONG); // a day since the first, which was at hour 6
    expect(m.p.N).toBe(2);
    expect(m.p.E).toBe(-2);
  });

  it('never goes past base +- 4, and a point a day at most, over many days', () => {
    let m = held('afraid', 9);
    let last = 0;
    for (let day = 1; day <= 14; day++) {
      m = settle(m, day * D, LONG);
      expect(m.p.N - last).toBeLessThanOrEqual(1);
      expect(Math.abs(m.p.N)).toBeLessThanOrEqual(4);
      expect(Math.abs(m.p.E)).toBeLessThanOrEqual(4);
      last = m.p.N;
    }
    expect(m.p.N).toBe(4);
    expect(m.p.E).toBe(-4);
  });

  it('measures the limit from the base, whatever the personality is now', () => {
    const base: Base = { ...ZERO, p: { ...ZERO.p, N: 7 } };
    let m = held('afraid', 9, newMind(base, 0));
    for (let day = 1; day <= 8; day++) m = settle(m, day * D, LONG);
    expect(m.p.N).toBe(10); // 7 + 4 would be 11
    expect(m.p.E).toBe(-4);
    expect(settle(held('sad', 9, { ...newMind(base, 0), p: { ...base.p, N: 10 } }), 7 * H, LONG).p.N).toBe(10);
  });

  it('driftMost and driftHours are the limits given', () => {
    let m = held('afraid', 9);
    for (let day = 1; day <= 10; day++) m = settle(m, day * D, { ...LONG, driftMost: 2 });
    expect(m.p.N).toBe(2);
    expect(settle(held('afraid', 9), 3 * H, { ...LONG, driftHours: 3 }).p.N).toBe(1);
    expect(settle(held('afraid', 9), 3 * H, LONG).p.N).toBe(0);
  });

  it('drift off changes nothing', () => {
    expect(moved(settle(held('afraid', 9), 30 * H, { ...LONG, drift: false }))).toEqual({});
  });

  it('time at 8 or beyond older than three days no longer counts', () => {
    let m = held('afraid', 9);
    m = settle(m, 5 * H, LONG); // five hours, not enough
    m = { ...m, m: { ...m.m, afraid: { v: 0, at: 5 * H } }, thought: null }; // and it ends
    m = settle(m, 4 * D, LONG);
    expect(m.extreme).toEqual([]);
    const later = push(m, { afraid: 3 }, '', false, 4 * D, LONG);
    expect(moved(settle(later, 5 * D, LONG))).toEqual({});
  });

  it('two rows can move one trait only once a day: the first in the table wins, the other waits', () => {
    // afraid high: N +1; glad high: N -1 -- both held
    const m = held('glad', 9, held('afraid', 9));
    // only one thought is kept, so hold afraid by a long return time instead
    expect(m.thought?.axis).toBe('glad');
    const s = settle({ ...m, thought: null }, 7 * H, { ...DEFAULT_MIND, returnHours: 720 });
    expect(s.p.N).toBe(1);
    expect(s.p.E).toBe(-1);
  });

  it('a drift stamp in the future (the clock was wrong) does not block for longer than a day from now', () => {
    const m: Mind = { ...held('afraid', 9), drifted: { N: 900 * D } };
    const s = settle(m, 7 * H, LONG);
    expect(s.drifted.N).toBeLessThanOrEqual(7 * H);
    expect(settle(s, 7 * H + D, LONG).p.N).toBe(1);
  });
});

describe('drift in a long absence', () => {
  /** afraid at 10 held 12 hours (three rounds), then fading: 12.8 hours at 8 or beyond, with the default config. */
  const afraid = (): Mind => ({ ...newMind(ZERO, 0), m: { ...newMind(ZERO, 0).m, afraid: { v: 10, at: 0 } }, thought: { axis: 'afraid', why: 'x', rounds: 3, since: 0 } });
  const same = (m: Mind) => ({ p: m.p, drifted: m.drifted, extreme: m.extreme });

  for (const days of [3, 4, 10, 40]) {
    it(`one settle after ${days} days still gives what the curve earned, stamped when it was earned`, () => {
      const s = settle(afraid(), days * D, DEFAULT_MIND);
      // 6 hours at hour 6; the 6.8 left at hour 30, a day later
      expect(moved(s)).toEqual({ N: 2, E: -2 });
      expect(s.drifted).toEqual({ N: 30 * H, E: 30 * H });
    });
  }
  it('is the same whether it settled once or often in between', () => {
    const once = settle(afraid(), 96 * H, DEFAULT_MIND);
    let often = afraid();
    for (const t of [5, 13, 29, 31, 50, 70.5, 96]) often = settle(often, t * H, DEFAULT_MIND);
    expect(same(often)).toEqual(same(once));
    const early = settle(afraid(), 20 * H, DEFAULT_MIND);
    expect(early.drifted).toEqual({ N: 6 * H, E: 6 * H }); // not the hour it was looked at
  });
  it('stays at most one a day and within 4 of base after any absence', () => {
    const long = { ...DEFAULT_MIND, returnHours: 100, maxRounds: 10 };
    const s = settle(held('afraid', 9), 40 * D, long);
    expect(s.p.N).toBe(4);
    expect(s.p.E).toBe(-4);
    expect(settle(held('afraid', 9), 2.2 * D, long).p.N).toBe(2); // fires at 6h, 30h; the third would be at 54h
  });
});

describe('extreme stays small', () => {
  it('is idempotent: settling again at the same moment changes nothing', () => {
    const once = settle(held('afraid', 9), 7 * H, LONG);
    expect(settle(once, 7 * H, LONG)).toEqual(once);
  });
  it('drops what is older than three days and stays under 100 however long it runs', () => {
    let m = newMind(ZERO, 0);
    for (let i = 1; i <= 600; i++) {
      m = push(m, { afraid: 3, mad: 3, sad: 3 }, '', false, i * 2 * H, { ...DEFAULT_MIND, strength: 3, drift: true });
      if (i % 50 === 0) { expect(m.extreme.length).toBeLessThanOrEqual(100); }
    }
    expect(m.extreme.length).toBeLessThanOrEqual(100);
    for (const e of m.extreme) expect(e.to).toBeGreaterThanOrEqual(600 * 2 * H - 3 * D);
  });
  it('a clock that went back does not leave a stretch in the future', () => {
    const m: Mind = { ...held('afraid', 9), extreme: [{ axis: 'afraid', sign: 1, from: 500 * H, to: 600 * H }] };
    const s = settle(m, 10 * H, LONG);
    for (const e of s.extreme) { expect(e.to).toBeLessThanOrEqual(10 * H); expect(e.from).toBeLessThanOrEqual(e.to); }
  });
  it('tolerates damaged extremes, a missing mind, a bad clock', () => {
    const bad = { ...held('afraid', 9), extreme: [null, { axis: 'x' }, { axis: 'afraid', sign: 1, from: NaN, to: 3 }, { axis: 'afraid', sign: 1, from: 5, to: 2 }], drifted: { N: NaN }, seen: NaN } as unknown as Mind;
    const s = settle(bad, 7 * H, LONG);
    expect(s.extreme.every((e) => Number.isFinite(e.from) && Number.isFinite(e.to) && e.from <= e.to)).toBe(true);
    expect(settle({} as Mind, 5 * H, LONG).p.N).toBe(0);
    expect(settle(held('afraid', 9), NaN, LONG).p.N).toBe(0);
    for (const t of [-5 * H, 1e18, -1e18]) expect(Number.isFinite(moodAt(settle(held('afraid', 9), t, LONG), t, LONG).afraid)).toBe(true);
  });
  it('does not change what it is given', () => {
    const m = held('afraid', 9);
    const before = JSON.stringify(m);
    settle(m, 30 * H, LONG);
    expect(JSON.stringify(m)).toBe(before);
  });
});

describe('the limits in Settings', () => {
  const start = () => setValues(newMind({ p: { O: 0, C: 0, E: 0, A: 0, N: 0 }, m: { glad: 0, mad: 0, sad: 0, afraid: 0, companionship: 0, belonging: 0, engagement: 0, excitement: 0 } }, 0), { m: { sad: 7 } }, 0, DEFAULT_MIND);
  const slow = { ...DEFAULT_MIND, returnHours: 720 };
  const H = 3_600_000;
  const N = (hours: number, cfg: MindConfig) => settle(start(), hours * H, cfg).p.N;

  it('how far out counts as an extreme', () => {
    expect(N(7, slow)).toBe(0);
    expect(N(7, { ...slow, driftAt: 6 })).toBe(1);
  });

  it('how long between one point and the next', () => {
    expect(N(20, { ...slow, driftAt: 6 })).toBe(1);
    expect(N(20, { ...slow, driftAt: 6, driftEvery: 0.25 })).toBe(3);
  });

  it('within how many days', () => {
    expect(N(60, { ...slow, driftAt: 6, driftHours: 36, driftDays: 1 })).toBe(0);
    expect(N(60, { ...slow, driftAt: 6, driftHours: 36, driftDays: 3 })).toBe(1);
  });
});
