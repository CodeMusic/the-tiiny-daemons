import { beforeEach, describe, expect, it } from 'vitest';
import type { AskMind, Heard, Question } from '../minds/ask';
import { Chats } from '../store/chats';
import { memory } from '../store/memory';
import { Answers } from './answers';

// One answer the test gives by hand.
type Turn = { question: Question, signal: AbortSignal, say: (d: Heard) => void, finish: (text: string, by?: string) => void, fail: (e?: Error) => void };

let chats: Chats;
let answers: Answers;
let turns: Turn[];
let thread: number;
const ask: AskMind = (question, say, signal) =>
  new Promise((ok, no) => turns.push({ question, signal, say, finish: (text, by = 'tiiny') => ok({ text, by }), fail: (e = new Error('cut')) => no(e) }));
const how = { ask, system: 'Be brief.', model: 'm', thinking: false };
const settle = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));
const kept = () => chats.messages(thread).map((m) => [m.role, m.text, m.state]);

beforeEach(() => {
  chats = new Chats(memory());
  answers = new Answers(chats, { saveMs: 20, showMs: 5 });
  turns = [];
  thread = chats.newThread({ mode: 'regular', title: '', model: '' });
});

describe('an answer', () => {
  it('is asked for with what was said, and kept whole', async () => {
    answers.send(thread, 'Hi', how);
    expect(turns[0].question).toMatchObject({ system: 'Be brief.', model: 'm', thinking: false, messages: [{ role: 'user', content: 'Hi' }] });
    turns[0].say({ by: 'tiiny' });
    turns[0].say({ thinking: 'Hm' });
    turns[0].say({ text: 'Hel' });
    turns[0].say({ text: 'lo' });
    expect(answers.live(thread)).not.toBeNull();
    await settle(10);
    expect(answers.live(thread)).toMatchObject({ text: 'Hello', thinking: 'Hm', by: 'tiiny' });
    turns[0].finish('Hello');
    await settle();
    expect(answers.live(thread)).toBeNull();
    expect(chats.messages(thread)).toMatchObject([{ text: 'Hi' }, { text: 'Hello', thinking: 'Hm', by: 'tiiny', state: 'whole' }]);
    answers.send(thread, 'More', how);
    expect(turns[1].question.messages).toEqual([{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }, { role: 'user', content: 'More' }]);
  });

  it('that came all at once, with no pieces, is kept too', async () => {
    answers.send(thread, 'Hi', how);
    turns[0].finish('Hello', 'Den PC');
    await settle();
    expect(chats.messages(thread)[1]).toMatchObject({ text: 'Hello', by: 'Den PC', state: 'whole' });
  });

  it('with no words is not an answer', async () => {
    answers.send(thread, 'Hi', how);
    turns[0].say({ thinking: 'Hm' });
    turns[0].finish(' ');
    await settle();
    expect(chats.messages(thread)[1]).toMatchObject({ text: '', state: 'partial' });
    expect(answers.why(chats.messages(thread)[1].id)).toBeTruthy();
  });

  it('that is thinking and no words says so, can be tried again, and is neither scored nor history', async () => {
    const scored: string[][] = [];
    const scoring = { ...how, thinking: true, onAnswered: (...said: string[]) => { scored.push(said); } };
    answers.send(thread, 'Hi', scoring);
    turns[0].say({ by: 'tiiny', thinking: 'Hmm. Well.' });
    turns[0].finish('');
    await settle();
    const { id, state } = chats.messages(thread)[1];
    expect([state, answers.why(id)]).toEqual(['partial', 'No answer came.']); // partial and last: Messages offers Try again
    expect(scored).toEqual([]);

    answers.send(thread, 'Are you there?', scoring);
    expect(turns[1].question.messages).toEqual([{ role: 'user', content: 'Hi\n\nAre you there?' }]);
    turns[1].say({ thinking: 'Hm.' });
    turns[1].finish('');
    await settle();
    answers.retry(thread, scoring);
    turns[2].finish('Yes.');
    await settle();
    const last = chats.messages(thread).at(-1)!;
    expect(last).toMatchObject({ text: 'Yes.', state: 'whole' });
    expect(answers.why(last.id)).toBeNull();
    expect(scored).toEqual([['Hi\n\nAre you there?', 'Yes.']]);
  });

  it('that turns out to have been thinking so far goes there', async () => {
    answers.send(thread, 'Hi', how);
    turns[0].say({ text: 'Hm' });
    turns[0].say({ wasThinking: true });
    turns[0].say({ text: 'Hello' });
    turns[0].finish('Hello');
    await settle();
    expect(chats.messages(thread)[1]).toMatchObject({ text: 'Hello', thinking: 'Hm', state: 'whole' });
  });

  it('for a conversation that cannot be read is not asked for, and is over, with why', async () => {
    const read = chats.messages.bind(chats);
    chats.messages = () => { throw new Error('disk'); };
    answers.send(thread, 'Hi', how);
    await settle();
    chats.messages = read;
    expect(turns).toHaveLength(0);
    expect(answers.live(thread)).toBeNull();
    const id = chats.messages(thread)[1].id;
    expect(answers.why(id)).toMatch(/read/);
    answers.retry(thread, how);
    turns[0].finish('Hello');
    await settle();
    expect(kept()[1]).toEqual(['assistant', 'Hello', 'whole']);
    expect(answers.why(id)).toBeNull();
  });

  it('is one at a time in a conversation; two conversations may both be answered', async () => {
    answers.send(thread, 'Hi', how);
    answers.send(thread, 'Hi again', how);
    expect(turns).toHaveLength(1);
    expect(kept()).toHaveLength(2);
    const other = chats.newThread({ mode: 'regular', title: '', model: '' });
    answers.send(other, 'Hi', how);
    turns[1].say({ text: 'Two' });
    turns[0].say({ text: 'One' });
    await settle(10);
    expect([answers.live(thread)?.text, answers.live(other)?.text]).toEqual(['One', 'Two']);
  });
});

describe('dropped mid-answer', () => {
  const drop = async () => {
    answers.send(thread, 'Hi', how);
    turns[0].say({ text: 'Hel' });
    turns[0].fail();
    await settle();
  };

  it('leaves one partial message, and Try again replaces it', async () => {
    await drop();
    expect(kept()).toEqual([['user', 'Hi', 'whole'], ['assistant', 'Hel', 'partial']]);
    expect(answers.why(chats.messages(thread)[1].id)).toBeTruthy();

    answers.retry(thread, how);
    expect(turns[1].question.messages).toEqual([{ role: 'user', content: 'Hi' }]); // not the part that came
    turns[1].say({ text: 'Hello ' });
    await settle(30);
    expect(kept()).toEqual([['user', 'Hi', 'whole'], ['assistant', 'Hello ', 'partial']]);
    turns[1].finish('Hello you');
    await settle();
    expect(kept()).toEqual([['user', 'Hi', 'whole'], ['assistant', 'Hello you', 'whole']]);
    expect(answers.why(chats.messages(thread)[1].id)).toBeNull();
  });

  it('a Try again that gets no words keeps what had come', async () => {
    await drop();
    answers.retry(thread, how);
    turns[1].say({ by: 'tiiny', thinking: 'Hm' });
    await settle(30);
    turns[1].fail();
    await settle();
    expect(kept()).toEqual([['user', 'Hi', 'whole'], ['assistant', 'Hel', 'partial']]);
    expect(chats.messages(thread)[1].thinking).toBe('');
  });

  it('only a last, unfinished answer can be tried again', async () => {
    await drop();
    answers.retry(thread, how);
    answers.retry(thread, how);
    expect(turns).toHaveLength(2);
    turns[1].finish('Hello');
    await settle();
    answers.retry(thread, how);
    expect(turns).toHaveLength(2);
  });

  it('saying something else instead leaves it, and sends it as it was', async () => {
    await drop();
    answers.send(thread, 'Go on', how);
    expect(turns[1].question.messages.map((m) => m.content)).toEqual(['Hi', 'Hel', 'Go on']);
  });

  it('before any words, has nothing in it, and is not sent back', async () => {
    answers.send(thread, 'Hi', how);
    turns[0].fail();
    await settle();
    expect(kept()).toEqual([['user', 'Hi', 'whole'], ['assistant', '', 'partial']]);
    answers.send(thread, 'Hello?', how);
    expect(turns[1].question.messages).toEqual([{ role: 'user', content: 'Hi\n\nHello?' }]);
  });

  it('words that come after the end change nothing', async () => {
    await drop();
    turns[0].say({ text: 'late' });
    await settle(30);
    expect(kept()[1]).toEqual(['assistant', 'Hel', 'partial']);
  });

  it('the app killed mid-answer: what came so far is a partial, once, and can be tried again', async () => {
    answers.send(thread, 'Hi', how);
    turns[0].say({ text: 'Hel' });
    await settle(40); // saved as it goes; then the app is gone, and nothing more is heard
    const opened = new Answers(chats);
    expect(kept()).toEqual([['user', 'Hi', 'whole'], ['assistant', 'Hel', 'partial']]);
    expect(opened.live(thread)).toBeNull();
    opened.retry(thread, how);
    turns[1].finish('Hello');
    await settle();
    expect(kept()).toEqual([['user', 'Hi', 'whole'], ['assistant', 'Hello', 'whole']]);
  });
});

describe('saving as it streams', () => {
  it('is not on every piece, and save() does it at once', async () => {
    let saves = 0;
    const save = chats.saveMessage.bind(chats);
    chats.saveMessage = (id, part) => { saves++; save(id, part); };
    answers.send(thread, 'Hi', how);
    for (let i = 0; i < 200; i++) turns[0].say({ text: 'x' });
    expect(saves).toBe(0);
    answers.save();
    expect(saves).toBe(1);
    expect(kept()[1]).toEqual(['assistant', 'x'.repeat(200), 'partial']);
    turns[0].say({ text: 'x' });
    await settle(40);
    expect(saves).toBe(2);
    await settle(40);
    expect(saves).toBe(2); // nothing new to save
  });

  it('that fails does not stop the answer', async () => {
    const save = chats.saveMessage.bind(chats);
    chats.saveMessage = () => { throw new Error('disk full'); };
    answers.send(thread, 'Hi', how);
    turns[0].say({ text: 'Hel' });
    await settle(40);
    chats.saveMessage = save;
    turns[0].finish('Hello');
    await settle();
    expect(kept()[1]).toEqual(['assistant', 'Hello', 'whole']);
  });
});

describe('stop', () => {
  it('ends it at once, though whoever was asked takes no notice, and keeps what came', async () => {
    answers.send(thread, 'Hi', how);
    turns[0].say({ text: 'Hel' });
    answers.stop(thread);
    await settle();
    expect(turns[0].signal.aborted).toBe(true);
    expect(answers.live(thread)).toBeNull();
    expect(kept()[1]).toEqual(['assistant', 'Hel', 'partial']);
    turns[0].finish('Hello');
    await settle();
    expect(kept()[1]).toEqual(['assistant', 'Hel', 'partial']);
  });

  it('and then deleting the conversation leaves nothing behind', async () => {
    answers.send(thread, 'Hi', how);
    turns[0].say({ text: 'Hel' });
    answers.stop(thread);
    chats.deleteThread(thread);
    await settle(30);
    expect(kept()).toEqual([]);
  });
});

describe('being told', () => {
  it('once for the start and the end, and for the words as they come but not for each', async () => {
    let told = 0;
    const rounds = new Set<number>();
    const off = answers.subscribe(() => { told++; rounds.add(answers.rounds()); });
    answers.send(thread, 'Hi', how);
    for (let i = 0; i < 100; i++) turns[0].say({ text: 'x' });
    await settle(20);
    expect(told).toBeLessThan(5);
    const live = answers.live(thread);
    expect(answers.live(thread)).toBe(live); // the same one until it changes
    turns[0].finish('x');
    await settle();
    expect(rounds.size).toBe(2);
    off();
    const before = told;
    answers.send(thread, 'Hi', how);
    expect(told).toBe(before);
  });
});

it('says when one is asked for, the first time or again, and not when none is', async () => {
  let begun = 0;
  answers = new Answers(chats, { saveMs: 20, showMs: 5, onAsk: () => { begun++; } });
  answers.retry(thread, how);
  expect(begun).toBe(0);
  answers.send(thread, 'Hi', how);
  expect(begun).toBe(1);
  answers.retry(thread, how);
  turns[0].fail();
  await settle();
  expect(begun).toBe(1);
  answers.retry(thread, how);
  expect(begun).toBe(2);
});
