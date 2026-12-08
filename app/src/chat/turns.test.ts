import { describe, expect, it } from 'vitest';
import type { Model } from '../net/gateway';
import { defaultSettings } from '../store/settings';
import { canSwitchThinking, chooseModel, fitTurns, systemMessage, thinkers, titleOf, toSend } from './turns';

const u = (text: string) => ({ role: 'user' as const, text });
const a = (text: string) => ({ role: 'assistant' as const, text });

describe('fitTurns', () => {
  it('keeps the newest, whole, in order', () => {
    const all = [u('1'.repeat(10)), a('2'.repeat(10)), u('3'.repeat(10))];
    expect(fitTurns(all, 30)).toEqual(all);
    expect(fitTurns(all, 29)).toEqual(all.slice(1));
    expect(fitTurns(all, 10)).toEqual(all.slice(2));
  });

  it('keeps the newest even when it alone is over the limit', () => {
    expect(fitTurns([u('a'), u('b'.repeat(99))], 10)).toEqual([u('b'.repeat(99))]);
    expect(fitTurns([], 10)).toEqual([]);
  });

  it('stops at the first that does not fit, with no gap', () => {
    expect(fitTurns([u('a'), a('b'.repeat(50)), u('c')], 10)).toEqual([u('c')]);
  });

  it('allows 24000 letters unless told', () => {
    const half = u('x'.repeat(12000));
    expect(fitTurns([half, half, half])).toHaveLength(2);
  });
});

describe('toSend', () => {
  it('sends who said what and nothing else: no thinking, no empty answer', () => {
    const all = [{ ...u('Hi'), thinking: '' }, { ...a('Hello'), thinking: 'Hm' }, u('More'), a(''), u('Please')];
    expect(toSend(all)).toEqual([
      { role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'More\n\nPlease' }, // in turns, as some models insist
    ]);
  });

  it('begins with the person, even when the first part was too long to send', () => {
    expect(toSend([u('x'.repeat(30000)), a('Yes'), u('So?')])).toEqual([{ role: 'user', content: 'So?' }]);
  });
});

describe('systemMessage', () => {
  const settings = (instructions: string, name: string, about: string) => ({ ...defaultSettings(), instructions, profile: { name, about, picture: 'p' } });

  it('is nothing when there is nothing to say', () => {
    expect(systemMessage(defaultSettings())).toBe('');
    expect(systemMessage(settings(' \n', ' ', '\n'))).toBe('');
  });

  it('has the instructions, and the profile, and only what is filled in', () => {
    expect(systemMessage(settings(' Be brief. ', '', ''))).toBe('Be brief.');
    const all = systemMessage(settings('Be brief.', 'Sam', 'I keep bees.'));
    expect(all).toMatch(/^Be brief\.\n\n.*Sam.*\n.*I keep bees\.$/s);
    expect(systemMessage(settings('', 'Sam', ''))).toMatch(/Sam/);
    expect(systemMessage(settings('', '', 'I keep bees.'))).not.toMatch(/undefined|called/);
  });
});

describe('titleOf', () => {
  it('is the first words, on one line', () => {
    expect(titleOf('  What is\n a   bee? ')).toBe('What is a bee?');
    expect(titleOf('Tell me everything there is to know about the honey bee and its ways')).toBe('Tell me everything there is to know…');
    expect(titleOf('x'.repeat(100))).toBe('x'.repeat(40) + '…');
    expect(titleOf('\u{1F98A}'.repeat(50))).toBe('\u{1F98A}'.repeat(40) + '…');
  });
});

const model = (id: string, type?: string, status = 'running', more: Partial<Model> = {}): Model => ({ id, type, status, display_name: id + '!', ...more });

describe('thinkers', () => {
  it('are the loaded models that can chat', () => {
    const yes = [model('a', 'Image-Text-to-Text'), model('b', 'Text Generation'), model('c')];
    const no = ['ASR', 'Text-to-Speech', 'Text-to-Image', 'Music Generation', 'Text Embedding', 'Text Reranking', 'Text-to-Video', 'Image-to-3D', 'Image-to-Text', 'Text Classification'];
    expect(thinkers([...yes, ...no.map((t) => model(t, t)), model('d', 'Text Generation', 'downloaded')])).toEqual(yes);
  });
});

describe('chooseModel', () => {
  const A = model('x/A', 'Text Generation');
  const B = model('x/B', 'Text Generation');
  const off = model('x/Off', 'Text Generation', 'downloaded');

  it("is the conversation's, or the usual one, or the first loaded", () => {
    expect(chooseModel([A, B], 'x/B', 'x/A')).toEqual({ id: 'x/B', name: 'x/B!', missing: false });
    expect(chooseModel([A, B], '', 'x/B').id).toBe('x/B');
    expect(chooseModel([A, B], '', '').id).toBe('x/A');
  });

  it('says when the one chosen is not loaded, and never takes another instead', () => {
    expect(chooseModel([A, off], 'x/Off', '')).toEqual({ id: 'x/Off', name: 'x/Off!', missing: true });
    expect(chooseModel([A], 'x/Gone', '')).toEqual({ id: 'x/Gone', name: 'Gone', missing: true });
    expect(chooseModel([], '', '')).toEqual({ id: '', name: '', missing: true });
  });

  it('with no list to go by, says nothing is missing', () => {
    expect(chooseModel(null, 'x/A', '')).toEqual({ id: 'x/A', name: 'A', missing: false });
    expect(chooseModel(null, '', '')).toEqual({ id: '', name: '', missing: false });
  });
});

describe('canSwitchThinking', () => {
  it('unless the model says it cannot', () => {
    expect(canSwitchThinking(model('a', '', '', { thinking: { supported: true, toggleable: true } }))).toBe(true);
    expect(canSwitchThinking(model('a'))).toBe(true);
    expect(canSwitchThinking(undefined)).toBe(true);
    expect(canSwitchThinking(model('a', '', '', { thinking: { supported: false } }))).toBe(false);
    expect(canSwitchThinking(model('a', '', '', { thinking: { supported: true, toggleable: false } }))).toBe(false);
  });
});
