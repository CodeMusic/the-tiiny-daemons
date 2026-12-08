import { describe, expect, it } from 'vitest';
import { piecesOf } from './words';

const said = (text: string) => piecesOf(text).join(' ');

describe('what is said aloud of an answer', () => {
  it('has passed sayable, however it was marked', () => {
    expect(said('I am a **DAEMON**. All _daemons_ are; so is [a daemon](https://x.example/daemon).')).toBe('I am a Daymon. All daymons are; so is a daymon.');
  });
  it('has passed it when joined to something else', () => {
    expect(said('The `daemon_core`, my_daemons, daemon2, DAEMONS3, daemonCore, dae\u00admon and dae\u200bmon')).toBe('The daymon core, my daymons, daymon 2, Daymons 3, daymon Core, daymon and daymon.');
    expect(said('DaemicomApp and shewstone_2')).toBe('Daymicom App and showstone 2.');
    expect(said('DAEMONS and daemonic stay whole, as does an iPhone4.')).toBe('Daymons and daemonic stay whole, as does an iPhone4.');
  });
  it('has no markdown', () => {
    expect(said('# A plan\n\n- **First**, ~~rest~~ *eat*\n- [x] Then __sleep__\n\n> Well *said **twice** over*\n\n---\n\n2. Last')).toBe('A plan. First, rest eat. Then sleep. Well said twice over. 2, Last.');
    expect(said('| Day | Meal |\n|---|:-:|\n| Monday | Soup |')).toBe('Day, Meal. Monday, Soup.');
    expect(said('snake_case_name and 2 * 3 stay. Stray ** goes.')).toBe('snake case name and 2 * 3 stay. Stray goes.');
  });
  it('has no code', () => {
    expect(said('Try this:\n\n```js\nlet x = 1;\n```\n\nPress `Enter`, not `x=>{y()}`.')).toBe('Try this: Press Enter, not.');
    expect(piecesOf('```\nonly code\n```')).toEqual([]);
    expect(said('Yes.\n```\nnever closed')).toBe('Yes.');
  });
  it('has no links read out', () => {
    expect(said('See https://example.com/a_b?c=1. Or [the page](http://x.example/(y) "t"), or <https://z.example>, or www.w.example, ![a cat](c.png)')).toBe('See a link. Or the page, or a link, or a link, a cat.');
  });
  it('has no emoji, tags or footnotes', () => {
    expect(said('Hello 👋🏽, friend ❤️! 👨‍👩‍👧 🇨🇦 1️⃣ <b>Yes</b><br>no[^1] &amp; so')).toBe('Hello, friend! 1 Yes no & so.');
    expect(piecesOf('👍 🎉 ---')).toEqual([]);
    expect(piecesOf('  ')).toEqual([]);
  });
  it('keeps other letters', () => {
    expect(said('Ça va? こんにちは。元気ですか？')).toBe('Ça va? こんにちは。 元気ですか？');
  });
});

describe('pieces', () => {
  const sentence = (n: number) => `${'word '.repeat(n)}end.`;
  it('are sentences, the first one short, so that it soon begins', () => {
    const pieces = piecesOf(Array.from({ length: 20 }, (_, i) => `This is sentence number ${i}, of twenty.`).join(' '));
    expect(pieces[0].length).toBeLessThanOrEqual(100);
    for (const p of pieces) {
      expect(p.length).toBeLessThanOrEqual(240);
      expect(p).toMatch(/^This .*\.$/);
    }
    expect(pieces.length).toBeLessThan(8);
  });
  it('never longer than a piece may be, and nothing lost', () => {
    const long = `${sentence(200)} ${'a, b; '.repeat(200)}${'x'.repeat(600)}`;
    const pieces = piecesOf(long);
    expect(Math.max(...pieces.map((p) => p.length))).toBeLessThanOrEqual(240);
    expect(pieces.join('').replace(/[\s.]/g, '')).toBe(long.replace(/[\s.]/g, ''));
  });
  it('do not break at a number', () => {
    expect(piecesOf('It is 3.5 metres.')).toEqual(['It is 3.5 metres.']);
  });
});
