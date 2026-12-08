import { describe, expect, it } from 'vitest';
import type { Heard, Question } from './ask';
import { fakePhone, fault } from './fakePhone';
import { askPhone, fitPhone, tokens } from './phone';

const question: Question = { system: 'The long one.', shortSystem: 'The short one.', messages: [{ role: 'user', content: 'Hi' }], model: 'm', task: 'quick' };
const never = new AbortController().signal;
const ROOM = 3100; // of its 4,096: the rest is for the answer

describe('askPhone', () => {
  it('asks with the short persona, the talk so far and what was said, and streams what comes', async () => {
    const { mind, asked, listeners } = fakePhone((say) => { say('Hel'); say('Hello'); return 'Hello you'; });
    const heard: Heard[] = [];
    const messages: Question['messages'] = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Yes?' }, { role: 'user', content: 'Again' }];
    expect(await askPhone(mind)({ ...question, messages }, (d) => heard.push(d), never)).toEqual({ text: 'Hello you', by: 'phone' });
    expect(asked).toMatchObject([{ system: 'The short one.', turns: messages.slice(0, 2), said: 'Again' }]);
    expect(heard).toEqual([{ by: 'phone' }, { text: 'Hel' }, { text: 'lo' }]);
    expect(listeners.size).toBe(0);
  });

  it("hears only its own answer's words", async () => {
    const { mind, listeners } = fakePhone((say, { id }) => { for (const l of listeners) l({ id: id + 1, text: 'Not yours' }); say('Mine'); return 'Mine'; });
    const heard: Heard[] = [];
    await askPhone(mind)(question, (d) => heard.push(d), never);
    expect(heard).toEqual([{ by: 'phone' }, { text: 'Mine' }]);
  });

  it('is unable without the module, when it says so, and when it cannot even say: asked each time', async () => {
    let can = false;
    const { mind, asked } = fakePhone(() => 'Hi', () => can);
    const broken = fakePhone(() => 'Hi', () => { throw new Error('broken'); }).mind;
    for (const m of [null, mind, broken]) await expect(askPhone(m)(question, () => {}, never)).rejects.toMatchObject({ kind: 'unable' });
    expect(asked).toEqual([]);
    can = true;
    expect((await askPhone(mind)(question, () => {}, never)).text).toBe('Hi');
  });

  it('a refusal, too much, and anything else are told apart', async () => {
    for (const [code, kind] of [['refused', 'refused'], ['full', 'full'], ['ERR_WHATEVER', 'failed']]) {
      const { mind, listeners } = fakePhone(() => { throw fault(code); });
      await expect(askPhone(mind)(question, () => {}, never)).rejects.toMatchObject({ kind });
      expect(listeners.size).toBe(0);
    }
  });

  it('Stop ends it, in the phone too', async () => {
    const stop = new AbortController();
    const { mind, asked, stopped } = fakePhone(() => new Promise((_, no) => { stop.signal.addEventListener('abort', () => no(fault('failed'))); }));
    setTimeout(() => stop.abort(), 10);
    await expect(askPhone(mind)(question, () => {}, stop.signal)).rejects.toMatchObject({ kind: 'stopped' });
    expect(stopped).toEqual([asked[0].id]);
  });

  it('stopped while it is asked whether it can, it is never asked to', async () => {
    const stop = new AbortController();
    const { mind, asked } = fakePhone(() => 'Hi', () => { stop.abort(); return true; });
    await expect(askPhone(mind)(question, () => {}, stop.signal)).rejects.toMatchObject({ kind: 'stopped' });
    expect(asked).toEqual([]);
  });
});

describe('fitPhone', () => {
  const all = ({ system, turns, said }: ReturnType<typeof fitPhone>) => [system, ...turns.map((t) => t.content), said].join('');
  const talk = (n: number, words: string): Question['messages'] =>
    Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}: ${words}` }));

  it('without a short persona, the long one, trimmed', () => {
    expect(fitPhone({ ...question, shortSystem: '' }).system).toBe('The long one.');
    const { system } = fitPhone({ ...question, shortSystem: '', system: 'Be kind. '.repeat(2000) });
    expect(system).toMatch(/^Be kind\./);
    expect(tokens(system)).toBeLessThan(ROOM / 3);
  });

  it('as many of the newest turns as fit, whole, the person first', () => {
    const messages = talk(61, 'words '.repeat(60));
    const { turns, said } = fitPhone({ ...question, messages });
    expect(said).toBe(messages[60].content);
    expect(turns.length).toBeGreaterThan(4);
    expect(turns).toEqual(messages.slice(60 - turns.length, 60));
    expect(turns[0].role).toBe('user');
    expect(tokens(all({ system: '', turns, said }))).toBeLessThan(ROOM);
  });

  it('what is being asked is always kept; too long, its start and its end are', () => {
    const said = 'START ' + 'word '.repeat(20000) + 'END';
    const fitted = fitPhone({ ...question, system: 'x '.repeat(9000), shortSystem: '', messages: [...talk(2, 'Hi'), { role: 'user', content: said }] });
    expect(fitted.said).toMatch(/^START[^]*END$/);
    expect(fitted.said.length).toBeGreaterThan(2000);
    expect(tokens(all(fitted))).toBeLessThan(ROOM);
  });

  it('counts scripts and numbers that take more room as more', () => {
    for (const words of ['これは長い文章です。', '3141592653', '\u{1F98A}']) {
      const { said } = fitPhone({ ...question, messages: [{ role: 'user', content: words.repeat(3000) }] });
      expect(said.length).toBeLessThan(ROOM);
      expect(said.isWellFormed()).toBe(true);
    }
  });
});
