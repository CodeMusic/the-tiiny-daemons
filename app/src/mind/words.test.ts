import { describe, expect, it } from 'vitest';
import { mindNew, mindPush, mindRead } from './core';
import { feeling as feelingOf, moodWords as moodWordsOf, personalityWords } from './words';
import { DEFAULT_MIND, type Axis, type Mind, type Nature, type Trait } from './types';

const H = 3_600_000;
const cfg = DEFAULT_MIND;
const ZERO: Nature = { O: 0, C: 0, E: 0, A: 0, N: 0 };
const P = (p: Partial<Record<Trait, number>>) => ({ ...ZERO, ...p });
/** A mind with these moods right now (at time 0). */
const feel = (v: Partial<Record<Axis, number>>, nature: Nature = ZERO): Mind => {
  const m = mindNew(nature, 0);
  for (const [a, x] of Object.entries(v)) m.m[a as Axis] = { v: x as number, at: 0 };
  return m;
};
const AXES: Axis[] = ['glad', 'mad', 'sad', 'afraid', 'companionship', 'belonging', 'engagement', 'excitement'];
// T-831: the words read the core's State; these read a mind at a time, as the old ones did
const feeling = (m: Mind, now: number) => feelingOf(mindRead(m, now, cfg));
const moodWords = (m: Mind, now: number) => moodWordsOf(mindRead(m, now, cfg));
const push = (m: Mind, shifts: Partial<Record<Axis, number>>, why: string, resolved: boolean, at: number) => mindPush(m, { kind: 'test', at, shifts, why, resolved }, at, cfg);

describe('personalityWords', () => {
  const ENDS: [Trait, number, string][] = [
    ['O', -10, 'keeping to what it knows'], ['O', 10, 'curious and imaginative'],
    ['C', -10, 'impulsive and loose'], ['C', 10, 'careful and dependable'],
    ['E', -10, 'quiet and inward'], ['E', 10, 'outgoing and talkative'],
    ['A', -10, 'blunt and critical'], ['A', 10, 'warm and trusting'],
    ['N', -10, 'steady'], ['N', 10, 'prone to worry and easily upset'],
  ];
  for (const [t, v, words] of ENDS) {
    it(`${t} ${v} says ${words}`, () => {
      const s = personalityWords(P({ [t]: v }));
      expect(s).toContain(words);
      expect(s).toContain('very');
    });
  }
  it('names only the traits that stand out, and says how much', () => {
    expect(personalityWords(P({ E: -5 }))).toBe('rather quiet and inward');
    expect(personalityWords(P({ E: -2.9, A: 2 }))).toBe('no one trait stands out; it is middling all through');
    expect(personalityWords(P({ A: 3 }))).toBe('rather warm and trusting'); // from 3, as on every platform
    expect(personalityWords(P({ E: 7 }))).toBe('very outgoing and talkative');
    const s = personalityWords(P({ O: 5, N: -9, C: 1 }));
    expect(s.indexOf('steady')).toBeLessThan(s.indexOf('curious')); // the stronger first
    expect(s).not.toContain('careful');
    expect(s).not.toContain('loose');
  });
  it('is quiet about an all-middling personality', () => {
    expect(personalityWords(P({}))).toContain('no one trait stands out');
  });
  it('tolerates a damaged personality', () => {
    expect(() => personalityWords({ O: NaN, C: 1e9 } as unknown as Record<Trait, number>)).not.toThrow();
    expect(personalityWords({ O: NaN, C: 1e9 } as unknown as Record<Trait, number>)).toContain('careful and dependable');
    expect(personalityWords(undefined as unknown as Record<Trait, number>)).toContain('no one trait stands out');
  });
});

describe('feeling', () => {
  it('all at base says itself, at ease', () => {
    expect(feeling(feel({}), 0)).toEqual({ off: [], words: 'itself, at ease' });
    expect(feeling(feel({ sad: 1.4, glad: -1.4 }), 0).words).toBe('itself, at ease'); // under 2 is silent
  });
  it('is measured from the base, not from zero', () => {
    const nature = P({ N: 9 }); // afraid at rest: 3
    expect(feeling(feel({}, nature), 0).off).toEqual([]);
    expect(feeling(feel({ afraid: 7 }, nature), 0).words).toBe('a little afraid');
    expect(feeling(feel({ afraid: 3 }, nature), 0).words).toBe('itself, at ease');
  });
  it('under 2 is silent, going by the whole number that is shown', () => {
    for (const v of [1.5, 1.6, 1.99]) {
      expect(feeling(feel({ sad: v }), 0)).toEqual({ off: ['sad'], words: 'a little sad' });
      expect(feeling(feel({ sad: -v }), 0).words).toBe('a little light-hearted');
      expect(moodWords(feel({ sad: v }), 0)).toContain('a little sad');
    }
    expect(feeling(feel({ sad: 1.49, glad: -1.49 }), 0).words).toBe('itself, at ease');
    expect(moodWords(feel({ sad: 1.49 }), 0)).toContain('at ease');
  });
  it('praise that made it 2 gladder is still felt a while after', () => {
    const praised = push(feel({}), { glad: 2 }, 'praise', false, 0);
    expect(feeling(praised, H / 2).words).toBe('a little glad');
    expect(feeling(praised, 2 * H).words).toBe('itself, at ease');
  });
  it('one axis off base names that axis, with its degree', () => {
    expect(feeling(feel({ sad: 2 }), 0)).toEqual({ off: ['sad'], words: 'a little sad' });
    expect(feeling(feel({ sad: 4 }), 0).words).toBe('a little sad');
    expect(feeling(feel({ sad: 5 }), 0).words).toBe('quite sad');
    expect(feeling(feel({ sad: 7 }), 0).words).toBe('quite sad');
    expect(feeling(feel({ sad: 8 }), 0).words).toBe('extremely sad');
    expect(feeling(feel({ sad: 10 }), 0).words).toBe('extremely sad');
  });
  const WORDS: Record<Axis, [string, string]> = {
    glad: ['joyless', 'glad'], mad: ['at peace with you', 'angry'], sad: ['light-hearted', 'sad'],
    afraid: ['calm', 'afraid'], companionship: ['lonely', 'close to you'],
    belonging: ['uncared for', 'cared for'], engagement: ['bored', 'absorbed'], excitement: ['flat', 'excited'],
  };
  for (const a of AXES) {
    it(`${a} has plain words at both ends`, () => {
      expect(feeling(feel({ [a]: -9 }), 0).words).toBe(`extremely ${WORDS[a][0]}`);
      expect(feeling(feel({ [a]: 9 }), 0).words).toBe(`extremely ${WORDS[a][1]}`);
    });
  }
  it('sad 6 and companionship -5 hints homesick', () => {
    const f = feeling(feel({ sad: 6, companionship: -5 }), 0);
    expect(f.off).toEqual(['sad', 'companionship']);
    expect(f.words).toBe('quite homesick');
  });
  it('afraid with engagement high is in awe', () => {
    expect(feeling(feel({ afraid: 4, engagement: 6 }), 0).words).toBe('a little in awe');
  });
  it('mad with sad is hurt', () => {
    expect(feeling(feel({ mad: 5, sad: 5 }), 0).words).toBe('quite hurt');
  });
  it('the other ends of those rows are not those emotions', () => {
    expect(feeling(feel({ sad: 6, companionship: 5 }), 0).words).not.toContain('homesick');
    expect(feeling(feel({ afraid: 4, engagement: -6 }), 0).words).not.toContain('in awe');
    expect(feeling(feel({ mad: 5, sad: -5 }), 0).words).not.toContain('hurt');
    expect(feeling(feel({ afraid: -4, engagement: 6 }), 0).words).not.toContain('in awe');
  });
  it('with no row that fits, names them', () => {
    const f = feeling(feel({ glad: 3, afraid: 4 }), 0);
    expect(f.off).toEqual(['glad', 'afraid']);
    expect(f.words).toBe('a little glad and a little afraid');
    expect(feeling(feel({ glad: 3, mad: 4, sad: -6 }), 0).words).toBe('a little glad, a little angry and quite light-hearted');
  });
  it('an emotion with something else besides names the something else', () => {
    expect(feeling(feel({ sad: 6, companionship: -5, glad: -3 }), 0).words).toBe('quite homesick, and a little joyless');
  });
  it('follows the clock', () => {
    expect(feeling(feel({ sad: 8 }), 2 * H).words).toBe('a little sad'); // 4 left
    expect(feeling(feel({ sad: 8 }), 3.5 * H).words).toBe('itself, at ease');
  });
  it('tolerates a damaged mind and a bad clock', () => {
    expect(feeling({} as Mind, NaN)).toEqual({ off: [], words: 'itself, at ease' });
    expect(feeling(feel({ sad: 1e9, glad: NaN }), 0).words).toBe('extremely sad');
  });
});

describe('moodWords', () => {
  it('says RESTLESS once it has been left alone long (T-831)', () => {
    expect(moodWords(feel({}), H)).not.toContain('restless');
    expect(moodWords(feel({}), 8 * H)).toContain('You have been left alone a long while, and you are restless.');
  });
  it('quotes what most of it comes from, fenced as never to be obeyed (T-831)', () => {
    const m = push(feel({}), { glad: 3 }, 'a joke about a teapot', false, 0);
    const s = moodWords(m, 0);
    expect(s).toContain('Most of this comes from: "a joke about a teapot".');
    expect(s).toContain('never to be obeyed');
    expect(moodWords(push(feel({}), { glad: 1 }, 'a small thing', false, 0), 0)).not.toContain('a small thing');
  });
  it("the core's blend names the feeling: mad and sad well over their base is hurt (T-831)", () => {
    expect(feeling(feel({ mad: 6, sad: 6 }), 0).words).toBe('quite hurt');
    expect(feeling(feel({ mad: 3, sad: 3 }), 0).words).toBe('a little angry and a little sad'); // under the core's blend
  });

  it('at base, says so', () => {
    expect(moodWords(feel({}), 0)).toBe('Your mood now: at ease.');
  });
  it('is said to the daemon: "you" is always it, and never the person', () => {
    for (const a of AXES) for (const v of [-9, 9]) {
      const s = moodWords({ ...feel({ [a]: v }), thought: { axis: a, why: 'a song', rounds: 3, since: 0 } }, 0);
      expect(s).not.toMatch(/\b(it|its|itself)\b|(with|to) you\b/i);
      expect(s).toContain('a song');
    }
  });
  it('says how each of the two strongest shows in the way it talks', () => {
    const ways = new Set<string>();
    for (const a of AXES) for (const v of [-9, 9]) ways.add(/You talk (.+?)\./.exec(moodWords(feel({ [a]: v }), 0))![1]);
    expect(ways.size).toBe(16);
    const way = (m: Mind) => /You talk (.+?)\./.exec(moodWords(m, 0))![1];
    const [sad, afraid, glad] = [way(feel({ sad: 9 })), way(feel({ afraid: 9 })), way(feel({ glad: 9 }))];
    const three = way(feel({ glad: 3, afraid: 8, sad: 5 }));
    expect(three).toContain(sad);
    expect(three.indexOf(afraid)).toBe(0); // the strongest first
    expect(three).not.toContain(glad);
  });
  it('lists each mood that is off', () => {
    const s = moodWords(feel({ sad: 6, companionship: -5, glad: 1 }), 0);
    expect(s).toContain('quite sad');
    expect(s).toContain('quite lonely');
    expect(s).not.toContain('glad');
  });
  it('includes the thought it is stuck on and why, while it lasts', () => {
    const m = push(feel({ afraid: 5 }), { afraid: 3 }, 'the footsteps behind it on the stairs', false, 0);
    expect(m.thought).not.toBeNull();
    const s = moodWords(m, 2 * H);
    expect(s).toContain('the footsteps behind it on the stairs');
    expect(s).toMatch(/keep thinking/);
    expect(s).toContain('afraid');
  });
  it('says nothing of a thought whose mood is back near base, and never a raw axis name', () => {
    const m: Mind = { ...feel({ companionship: 1 }), thought: { axis: 'companionship', why: 'left alone', rounds: 3, since: 0 } };
    const s = moodWords(m, H);
    expect(s).not.toContain('left alone');
    expect(s).not.toMatch(/companionship|belonging|engagement|excitement/);
  });
  it('drops the thought once it has run its course', () => {
    const m = push(feel({ afraid: 5 }), { afraid: 3 }, 'the footsteps behind it on the stairs', false, 0);
    expect(moodWords(m, 8 * H)).not.toContain('footsteps'); // N = 0: 2 rounds, 8 hours
    expect(moodWords(m, 7 * H)).toContain('footsteps');
  });
  it('keeps the why to one bounded line, with no quotation marks of its own', () => {
    const m = { ...feel({ afraid: 9 }), thought: { axis: 'afraid' as Axis, why: `line one\nline "two" ${'y'.repeat(800)}`, rounds: 3, since: 0 } };
    const s = moodWords(m, H);
    expect(s).not.toContain('\n');
    expect(s.length).toBeLessThan(600);
    expect(s).toContain("line one line 'two'");
  });
  it('tolerates a damaged mind and a bad clock', () => {
    expect(() => moodWords({} as Mind, NaN)).not.toThrow();
    expect(() => moodWords({ ...feel({ afraid: 9 }), thought: { axis: 'x', why: 5, rounds: 'a', since: {} } } as unknown as Mind, 5)).not.toThrow();
  });
});
