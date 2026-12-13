import { describe, expect, it } from 'vitest';
import { mindNew as newMind, mindRead, mindSetValues as setValues } from '../mind/core';
import { moodWords, personalityWords } from '../mind/words';
import { defaultSettings } from '../store/settings';
import { DAEMONS, daemonOf } from './catalog';
import { systemFor } from './prompt';

const now = 1_700_000_000_000;
const frost = daemonOf(343)!;
const settings = () => ({ ...defaultSettings(), instructions: 'Answer in Welsh.', profile: { name: 'Sam', picture: 'picture-1.jpg', about: 'I keep bees.' } });
const rest = () => mindRead(newMind(frost.base.p, now), now, settings().mind).base;
const full = (d = frost, s = settings(), mind = newMind(d.base.p, now)) => systemFor(d, mind, s, { short: false, now });
const short = (d = frost, s = settings(), mind = newMind(d.base.p, now)) => systemFor(d, mind, s, { short: true, now });
const inOrder = (text: string, parts: string[]) => {
  const at = parts.map((p) => text.indexOf(p));
  expect(at.every((n) => n >= 0), `${parts[at.indexOf(-1)]} in ${text}`).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};

describe('who a daemon is', () => {
  it('is said in order: persona, personality, mood, how to speak, profile, default instructions', () => {
    const { mind: cfg } = settings();
    const sad = setValues(newMind(frost.base.p, now), { m: { sad: 6 } }, now, cfg);
    inOrder(full(frost, settings(), sad), [
      'You are PERMAFROST', frost.said, frost.entry, personalityWords(frost.base.p), moodWords(mindRead(sad, now, cfg)), 'Talk with the person as PERMAFROST', 'is called Sam.', 'I keep bees.', 'Answer in Welsh.',
    ]);
  });

  it('short, is in the same order', () => {
    const sad = setValues(newMind(frost.base.p, now), { m: { sad: 6, glad: -3 } }, now, settings().mind);
    inOrder(short(frost, settings(), sad), ['PERMAFROST', frost.said, personalityWords(frost.base.p), 'quite sad', 'Talk as PERMAFROST', 'Sam', 'I keep bees.', 'Answer in Welsh.']);
  });

  it('short, names the strongest mood and no other', () => {
    const { mind: cfg } = settings();
    const mind = setValues(newMind(frost.base.p, now), { m: { glad: -9, sad: 4 } }, now, cfg);
    expect(short(frost, settings(), mind)).toContain('extremely joyless');
    expect(short(frost, settings(), mind)).not.toContain('a little sad');
  });

  it('short, is under 900 characters, with its name and what it says of itself, for every daemon and whatever is in Settings', () => {
    const s = { ...settings(), instructions: 'y'.repeat(4000), profile: { name: 'n'.repeat(80), picture: '', about: '\u{1F41D}'.repeat(1000) } };
    for (const d of DAEMONS) {
      const worst = setValues(newMind(d.base.p, now), { p: { O: -10, C: 10, E: -10, A: -10, N: 10 }, m: { mad: -10, sad: 10, companionship: -10 } }, now, s.mind);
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
    const sad = setValues(newMind(frost.base.p, now), { m: { sad: 9 } }, now, cfg);
    const later = (short: boolean) => systemFor(frost, sad, settings(), { short, now: now + 5 * 3_600_000 });
    expect(full(frost, settings(), sad)).toContain('extremely sad');
    expect(later(false)).not.toContain('sad');
    expect(later(true)).not.toContain('sad');
  });

  it('full, says what to do when asked about itself, and how it feels: the one mood, or the one feeling several make', () => {
    const { mind: cfg } = settings();
    const at = (m: object) => full(frost, settings(), setValues(newMind(frost.base.p, now), { m }, now, cfg));
    const b = mindRead(newMind(frost.base.p, now), now, cfg).base; // T-831: its mood at rest, from its nature
    const asked = (text: string) => text.split('Asked how you feel')[1];
    expect(asked(at({ sad: b.sad + 6 }))).toContain('quite sad');
    expect(asked(at({ sad: b.sad + 6, companionship: b.companionship - 5 }))).toContain('quite homesick');
    expect(asked(at({ glad: b.glad + 3, afraid: b.afraid + 3 }))).toMatch(/one feeling.*a little glad and a little afraid/s);
    expect(asked(full())).toContain('at ease');
    expect(full()).not.toContain('itself'); // it would be said back as it is
    expect(asked(at({ companionship: b.companionship + 6 }))).toContain('close to the person');
  });

  it('short, does too, and names the feeling several moods make', () => {
    const mind = setValues(newMind(frost.base.p, now), { m: { sad: rest().sad + 6, companionship: rest().companionship - 5 } }, now, settings().mind);
    expect(short(frost, settings(), mind)).toContain('quite homesick');
    expect(short()).toMatch(/at ease.*Asked how you feel/s);
  });

  it('short, "you" is always the daemon, and never the person', () => {
    for (const [m, words] of [[{ mad: -10 }, 'at peace with the person'], [{ companionship: 10 }, 'close to the person']] as const) {
      const text = short(frost, settings(), setValues(newMind(frost.base.p, now), { m }, now, settings().mind));
      expect(text).toContain(words);
      expect(text).not.toMatch(/(with|to) you\b/);
    }
  });

  it('asked about itself, it tells what matters to it: from what it says of itself, its personality and its mood', () => {
    for (const text of [full(), short()]) {
      const [before, after] = text.split(/Asked [^.]*about yourself/);
      const told = after.split('Asked')[0];
      for (const named of [/matters/, /(say|said) of yourself/, /personality/, /mood/, /new words/]) expect(told).toMatch(named);
      expect(before).toMatch(/(say|said) of yourself: The ground under me/); // which is named where it is given
    }
  });

  // A real model said whatever was put in quotation marks as its own, word for word, to almost everything.
  it('gives it no lines to recite: each of its words once, as what the person has read, and nothing in quotation marks', () => {
    for (const d of DAEMONS) {
      for (const text of [full(d), short(d)]) {
        expect(text.split(d.said)).toHaveLength(2);
        expect(text).not.toContain(`"${d.said}`);
        expect(text).not.toMatch(/in your own words: "|Your INDEX entry says/);
        expect(text).toMatch(/person has (already )?read/);
        expect(text).toMatch(/don't say it back/);
        expect(text).toMatch(/last thing (they|the person) said/);
        expect(text).not.toMatch(/^\s*[-*\d]/m); // a list of rules makes it think aloud
      }
      expect(full(d).split(d.entry)).toHaveLength(d.entry === d.said ? 1 : 2);
    }
  });

  it('is given for every daemon', () => {
    for (const d of DAEMONS) inOrder(full(d), [`You are ${d.name}`, d.said, `Talk with the person as ${d.name}`]);
  });
});
