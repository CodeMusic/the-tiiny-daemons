import { beforeEach, describe, expect, it } from 'vitest';
import { voiceRecipe } from '../../vendor/companion/src/psyche/voices';
import { DAEMONS, daemonOf } from '../daemons/catalog';
import type { AskMind, Question } from '../minds/ask';
import { memory } from '../store/memory';
import { newVoice, originalVoice, RECIPE_MOST, Voices } from './recipe';

const frost = daemonOf(343)!;
let voices: Voices;
beforeEach(() => { voices = new Voices(memory()); });

describe("a daemon's voice", () => {
  it("is the companion's, for all of them", () => {
    for (const d of DAEMONS) expect(voices.recipe(d)).toBe(voiceRecipe({ types: d.types, category: d.category, species: d.id }));
    expect(new Set(DAEMONS.map(originalVoice)).size).toBe(DAEMONS.length);
  });
  it('is the edited one, once edited, for that daemon alone, until the original is wanted again', () => {
    const others = voices.recipe(daemonOf(1)!);
    let told = 0;
    voices.subscribe(() => { told++; });
    voices.save(frost, 'A voice like gravel.');
    expect([voices.recipe(frost), voices.own(frost)]).toEqual(['A voice like gravel.', 'A voice like gravel.']);
    expect(voices.recipe(daemonOf(1)!)).toBe(others);
    voices.forget(frost);
    expect([voices.recipe(frost), voices.own(frost), told]).toEqual([originalVoice(frost), null, 2]);
  });
  it('emptied, or as the original is, is the original', () => {
    voices.save(frost, 'Gravel.');
    voices.save(frost, '  ');
    expect(voices.recipe(frost)).toBe(originalVoice(frost));
    voices.save(frost, originalVoice(frost));
    expect(voices.own(frost)).toBe(null);
  });
});

describe('a new voice', () => {
  let asked: Question[];
  const ask = (text: string): AskMind => async (q) => { asked.push(q); return { text, by: 'tiiny' }; };
  beforeEach(() => { asked = []; });

  it('is asked of the model given, and saved', async () => {
    expect(await newVoice(frost, { ask: ask('"A **low**, slow voice,\nlike ice settling."'), model: 'large', voices })).toBe(true);
    expect(voices.own(frost)).toBe('A low, slow voice, like ice settling.');
    expect(asked[0]).toMatchObject({ model: 'large', task: 'think' });
    const all = asked[0].system + asked[0].messages[0].content;
    for (const part of [frost.name, frost.said]) expect(all).toContain(part);
    expect(asked[0].maxTokens).toBeLessThan(1000);
  });
  it('is not what it has now', async () => {
    voices.save(frost, 'A voice like gravel.');
    await newVoice(frost, { ask: ask('A voice like a small wet bell, quick and shy.'), model: '', voices });
    expect(asked[0].messages[0].content).toContain('A voice like gravel.');
  });
  it('that never comes, or is no voice, changes nothing', async () => {
    voices.save(frost, 'Gravel.');
    const failing: AskMind = async () => { throw new Error('no'); };
    for (const a of [failing, ask(''), ask('No.')]) expect(await newVoice(frost, { ask: a, model: '', voices })).toBe(false);
    expect(voices.own(frost)).toBe('Gravel.');
  });
  it('is never too long to send', async () => {
    await newVoice(frost, { ask: ask('A soft voice. '.repeat(200)), model: '', voices });
    expect(voices.own(frost)!.length).toBeLessThanOrEqual(RECIPE_MOST);
    expect(voices.own(frost)).toMatch(/voice\.$/);
  });
});
