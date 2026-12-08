import { describe, expect, it } from 'vitest';
import { newMind, setValues } from '../mind/mood';
import { moodWords, personalityWords } from '../mind/words';
import { defaultSettings } from '../store/settings';
import { DAEMONS, daemonOf } from './catalog';
import { systemFor } from './prompt';

const now = 1_700_000_000_000;
const frost = daemonOf(343)!;
const settings = () => ({ ...defaultSettings(), instructions: 'Answer in Welsh.', profile: { name: 'Sam', picture: 'picture-1.jpg', about: 'I keep bees.' } });
const full = (d = frost, s = settings(), mind = newMind(d.base, now)) => systemFor(d, mind, s, { short: false, now });
const short = (d = frost, s = settings(), mind = newMind(d.base, now)) => systemFor(d, mind, s, { short: true, now });
const inOrder = (text: string, parts: string[]) => {
  const at = parts.map((p) => text.indexOf(p));
  expect(at.every((n) => n >= 0), `${parts[at.indexOf(-1)]} in ${text}`).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};

describe('who a daemon is', () => {
  it('is said in order: persona, personality, mood, how to speak, profile, default instructions', () => {
    const { mind: cfg } = settings();
    const sad = setValues(newMind(frost.base, now), { m: { sad: 6 } }, now, cfg);
    inOrder(full(frost, settings(), sad), [
      'You are PERMAFROST', frost.said, frost.entry, personalityWords(frost.base.p), moodWords(sad, now, cfg), 'Speak as PERMAFROST', 'is called Sam.', 'I keep bees.', 'Answer in Welsh.',
    ]);
  });

  it('short, is in the same order', () => {
    const sad = setValues(newMind(frost.base, now), { m: { sad: 6, glad: -3 } }, now, settings().mind);
    inOrder(short(frost, settings(), sad), ['PERMAFROST', frost.said, personalityWords(frost.base.p), 'quite sad', 'Speak as PERMAFROST', 'Sam', 'I keep bees.', 'Answer in Welsh.']);
  });

  it('short, names the strongest mood and no other', () => {
    const { mind: cfg } = settings();
    const mind = setValues(newMind(frost.base, now), { m: { glad: -9, sad: 4 } }, now, cfg);
    expect(short(frost, settings(), mind)).toContain('extremely joyless');
    expect(short(frost, settings(), mind)).not.toContain('a little sad');
  });

  it('short, is under 900 characters, with its name and what it says of itself, for every daemon and whatever is in Settings', () => {
    const s = { ...settings(), instructions: 'y'.repeat(4000), profile: { name: 'n'.repeat(80), picture: '', about: '\u{1F41D}'.repeat(1000) } };
    for (const d of DAEMONS) {
      const worst = setValues(newMind(d.base, now), { p: { O: -10, C: 10, E: -10, A: -10, N: 10 }, m: { mad: -10, sad: 10, companionship: -10 } }, now, s.mind);
      for (const text of [short(d), short(d, s, worst), short(d, defaultSettings())]) {
        expect(text.length, d.name).toBeLessThan(900);
        expect(text).toContain(d.name);
        expect(text).toContain(d.said);
        expect(text.isWellFormed()).toBe(true); // no emoji cut in half
      }
    }
  });

  it('says nothing of a person or instructions there are none of', () => {
    for (const text of [full(frost, defaultSettings()), short(frost, defaultSettings())]) {
      expect(text).not.toContain('is called');
      expect(text).not.toMatch(/undefined|null|NaN/);
      expect(text).toBe(text.trim());
    }
  });

  it('never has the picture in it', () => {
    expect(full() + short()).not.toContain('picture-1');
  });

  it('the mood is as it is at that moment: it fades', () => {
    const { mind: cfg } = settings();
    const sad = setValues(newMind(frost.base, now), { m: { sad: 9 } }, now, cfg);
    const later = (short: boolean) => systemFor(frost, sad, settings(), { short, now: now + 5 * 3_600_000 });
    expect(full(frost, settings(), sad)).toContain('extremely sad');
    expect(later(false)).not.toContain('sad');
    expect(later(true)).not.toContain('sad');
  });

  it('full, says what to do when asked about itself, and how it feels: the one mood, or the one feeling several make', () => {
    const { mind: cfg } = settings();
    const at = (m: object) => full(frost, settings(), setValues(newMind(frost.base, now), { m }, now, cfg));
    const b = frost.base.m;
    expect(full()).toMatch(/Asked about itself.*personality.*mood/s);
    expect(full().split('Asked about itself')[1]).toContain(frost.said);
    expect(at({ sad: b.sad + 6 })).toMatch(/Asked how it feels.*quite sad/s);
    expect(at({ sad: b.sad + 6, companionship: b.companionship - 5 }).split('Asked how it feels')[1]).toContain('quite homesick');
    expect(at({ glad: b.glad + 3, afraid: b.afraid + 3 }).split('Asked how it feels')[1]).toMatch(/one feeling.*a little glad and a little afraid/s);
    expect(full().split('Asked how it feels')[1]).toContain('itself, at ease');
  });

  it('short, does too, and names the feeling several moods make', () => {
    const mind = setValues(newMind(frost.base, now), { m: { sad: frost.base.m.sad + 6, companionship: frost.base.m.companionship - 5 } }, now, settings().mind);
    expect(short(frost, settings(), mind)).toContain('quite homesick');
    expect(short()).toMatch(/at ease.*Asked how you feel/s);
    expect(short()).toMatch(/Asked about yourself/);
  });

  it('short, "you" is always the daemon, and never the person', () => {
    for (const [m, words] of [[{ mad: -10 }, 'at peace with the person'], [{ companionship: 10 }, 'close to the person']] as const) {
      const base = { ...frost.base, m: { ...frost.base.m, mad: 0, companionship: 0 } };
      const text = short(frost, settings(), setValues(newMind(base, now), { m }, now, settings().mind));
      expect(text).toContain(words);
      expect(text).not.toMatch(/(with|to) you\b/);
    }
  });

  it('is given for every daemon', () => {
    for (const d of DAEMONS) inOrder(full(d), [`You are ${d.name}`, d.said, `Speak as ${d.name}`]);
  });
});
