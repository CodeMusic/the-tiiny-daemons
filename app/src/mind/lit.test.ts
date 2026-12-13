// T-831: MEMORY-LIT FEELINGS as the Tiiny has it: the shared cases run on the copy, what a chat is tagged with, and the
// memory kept beside each mind on this phone
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { daemonOf } from '../daemons/catalog';
import { memory as sqlMemory } from '../store/memory';
import type { Sql } from '../store/chats';
import { DEFAULT_CONFIG, litFold, litPush, litRead, memoryNew, mindNew, mindSettle, type LitEvent, type LitWho, type Memory, type Nature } from './core';
import { Minds, lastFold, litWho } from './minds';
import { topicsOf } from './topics';
import { DEFAULT_MIND } from './types';

type Step = { at: number, event?: LitEvent, fold?: true, expect?: Record<string, unknown> };
type Case = { name: string, species: Nature, who: LitWho, start: number, steps: Step[] };
const { cases } = JSON.parse(readFileSync(new URL('../../vendor/companion/test/mind/lit-cases.json', import.meta.url), 'utf8')) as { cases: Case[] };
const at = (o: unknown, path: string): unknown => path.split('.').reduce<any>((x, k) => (x == null ? undefined : x[k]), o);

describe("MEMORY-LIT FEELINGS' shared cases, on the Tiiny's copy (T-831)", () => {
  it('has them all', () => expect(cases.length).toBeGreaterThanOrEqual(8));
  for (const c of cases) {
    it(c.name, () => {
      let mind = mindNew(c.species, c.start), memory: Memory = memoryNew();
      for (const [i, s] of c.steps.entries()) {
        mind = mindSettle(mind, s.at, DEFAULT_CONFIG);
        if (s.fold) memory = litFold(memory, s.at);
        if (s.event) ({ mind, memory } = litPush(mind, memory, s.event, s.at, c.who));
        const state = { ...litRead(mind, memory, s.at, DEFAULT_CONFIG), memory: { likenesses: memory.likenesses.length, pending: memory.pending.length, traces: memory.traces.length } };
        for (const [path, want] of Object.entries(s.expect ?? {})) {
          const got = at(state, path);
          if (typeof want === 'number') expect(got, `${c.name}, step ${i}: ${path}`).toBeCloseTo(want, 2);
          else expect(got, `${c.name}, step ${i}: ${path}`).toEqual(want);
        }
      }
    });
  }
});

describe('what a chat is about (T-831)', () => {
  it('names the senses, then its own longest words, never the plain ones', () => {
    expect(topicsOf('Will you sing me the song about the lighthouse and the blue boat?')).toEqual(['music', 'colour', 'lighthouse', 'blue', 'boat', 'sing']);
    expect(topicsOf('what about that, though?')).toEqual([]);
    expect(topicsOf(undefined as never)).toEqual([]);
  });
});

describe("a daemon's memory on this phone (T-831)", () => {
  const a = daemonOf(343)!;
  let sql: Sql, now: number, minds: Minds;
  beforeEach(() => { sql = sqlMemory(); now = 1_700_000_000_000; minds = new Minds(sql, () => now); });
  const kept = () => JSON.parse(sql.all<{ mind: string }>('SELECT mind FROM minds WHERE daemon = ?', a.id)[0].mind);

  it('knows its sides from its types, and its number as its seed', () => {
    const w = litWho(a, now);
    expect(w.seed).toBe(343);
    expect(w.sides.length).toBe(a.types.length);
  });
  it('folds at the last 4 a.m.', () => {
    const d = new Date(now); d.setHours(4, 0, 0, 0);
    const want = d.getTime() > now ? d.getTime() - 86_400_000 : d.getTime();
    expect(lastFold(now)).toBe(want);
  });
  it('remembers what a chat moved, with its topics, beside the mind', () => {
    minds.feel(a, DEFAULT_MIND, (_m, t) => ({ kind: 'chat', at: t, shifts: { glad: 2 }, together: true, tags: ['lighthouse'] }));
    const k = kept();
    expect(k.v).toBe(2);
    expect(k.memory.traces).toEqual([{ kind: 'chat', at: now, push: { glad: 2 }, tags: ['lighthouse'], kept: true }]);
    expect(k.memory.folded).toBe(now);
  });
  it('reads a mind kept before memory came, and gives it one', () => {
    minds.change(a, DEFAULT_MIND, (m) => m);
    expect(kept().memory).toBeUndefined();
    minds.feel(a, DEFAULT_MIND, (_m, t) => ({ kind: 'chat', at: t, shifts: { sad: 1 } }));
    expect(kept().memory.traces).toHaveLength(1);
  });
  it('feels a second sad chat on the same thing more for the first', () => {
    const feel = (shifts: Record<string, number>) => minds.feel(a, DEFAULT_MIND, (_m, t) => ({ kind: 'chat', at: t, shifts, tags: ['lighthouse'] }));
    feel({ sad: 1.5 });
    now += 3_600_000;
    feel({ sad: 1.5 });
    const traces = kept().memory.traces;
    expect(traces[1].push.sad).toBeGreaterThan(traces[0].push.sad);
  });
});
