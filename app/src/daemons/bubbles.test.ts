import { describe, expect, it } from 'vitest';

import { ahead, heardBy, inputOf, noteHeard, noteShown, personalityOf, showing, wasClosed } from './bubbles';
import { DAEMONS } from './catalog';

const [one, two] = DAEMONS;
const at = (iso: string) => new Date(iso);
const memory = () => {
  const m = new Map<string, string>();
  return { get: (n: string) => m.get(n) ?? null, set: (n: string, v: string) => { m.set(n, v); } };
};

describe("a daemon's bubbles", () => {
  it('are the same for the same daemon and time, and another daemon has its own', () => {
    const now = at('2026-12-12T14:00:00');
    expect(ahead(one, now, null)).toEqual(ahead(one, now, null));
    expect(personalityOf(one)).not.toBe(personalityOf(two));
  });

  it("are on the day's note: Saturday's is B", () => {
    const now = at('2026-12-12T14:00:00'); // a Saturday
    expect(inputOf(one, now, null).root).toBe(71);
    for (const b of ahead(one, now, null, 24)) expect(b.notes[0]).toBeGreaterThanOrEqual(59);
  });

  it('never ask to be fed or trained: nothing here can do either', () => {
    for (let d = 0; d < 7; d++) {
      const now = new Date(2026, 11, 6 + d, 0, 0);
      for (const b of ahead(one, now, Date.now(), 24)) expect(b.emoji).not.toContain('🍎');
    }
  });

  it('miss you after a quiet day, and only dream at night', () => {
    const kinds = new Set<string>();
    for (let d = 0; d < 14; d++) {
      const now = new Date(2026, 11, d + 1, 0, 0);
      for (const b of ahead(one, now, now.getTime() - 30 * 3.6e6, 24)) {
        kinds.add(b.kind);
        if (b.kind === 'dream') expect(new Date(b.from).getHours() >= 23 || new Date(b.from).getHours() < 6).toBe(true);
      }
    }
    expect(kinds.has('lonely')).toBe(true);
  });

  it('announce a holiday with a 📣 and its words', () => {
    const now = new Date(2026, 11, 25, 9, 0);
    const news = ahead(one, now, null, 12).find((b) => b.kind === 'announce');
    expect(news?.emoji[0]).toBe('📣');
    expect(news?.text).toMatch(/Happy/);
  });

  it('show a speech key only once its voice is here, and never one closed', () => {
    let list: ReturnType<typeof ahead> = [];
    for (let d = 1; d < 30 && !list.some((b) => b.kind === 'speak'); d++) {
      const now = new Date(2026, 10, d, 6, 0);
      list = ahead(one, now, Date.now(), 17);
    }
    const speak = list.find((b) => b.kind === 'speak')!;
    expect(speak.text).toBeTruthy();
    const when = new Date(Date.parse(speak.from) + 1000);
    expect(showing(list, when, () => false, () => false)).toBeNull();
    expect(showing(list, when, () => false, () => true)?.id).toBe(speak.id);
    expect(showing(list, when, (id) => id === speak.id, () => true)).toBeNull();
  });

  it('are kept once shown, for each daemon, with whether each was closed', () => {
    const keep = memory();
    const now = at('2026-12-12T14:00:00');
    const [a] = ahead(one, now, null, 24);
    const [b] = ahead(two, now, null, 24);
    noteShown(keep, a, now, false);
    noteShown(keep, a, now, false);
    noteShown(keep, b, now, false);
    noteHeard(keep, a.id, 'closed');
    expect(heardBy(keep, one).map((h) => h.id)).toEqual([a.id]);
    expect(wasClosed(keep, a.id)).toBe(true);
    expect(wasClosed(keep, b.id)).toBe(false);
  });
});
