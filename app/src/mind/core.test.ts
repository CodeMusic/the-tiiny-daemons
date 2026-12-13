import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, mindNew, mindRead } from './core';
import { DEFAULT_MIND } from './types';

// T-831: the Tiiny feels by ONE MIND's core; this is its one door in
describe('the core, as the Tiiny has it', () => {
  it("keeps every number of the core's, and adds strength at 1", () => {
    expect(DEFAULT_MIND.strength).toBe(1);
    for (const [k, v] of Object.entries(DEFAULT_CONFIG)) expect(DEFAULT_MIND[k as keyof typeof DEFAULT_MIND], k).toEqual(v);
  });

  it('reads a new mind at its base', () => {
    const p = { O: 3, C: 0, E: 0, A: 0, N: 0 };
    const s = mindRead(mindNew(p, 0), 0, DEFAULT_MIND);
    expect(s.mood).toEqual(s.base);
    expect(s.base.engagement).toBe(1);
  });
});
