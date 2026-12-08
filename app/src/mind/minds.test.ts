import { beforeEach, describe, expect, it } from 'vitest';
import { Answers, type How } from '../chat/answers';
import { daemonOf } from '../daemons/catalog';
import type { AskMind } from '../minds/ask';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import { Minds, talkMoves } from './minds';
import { moodAt, newMind, push, setValues } from './mood';
import { DEFAULT_MIND, type Mind } from './types';

const HOUR = 3_600_000;
const a = daemonOf(343)!;
const b = daemonOf(1)!;
const cfg = DEFAULT_MIND;
let sql: Sql;
let now: number;
let minds: Minds;
const open = () => new Minds(sql, () => now);
const sad = (d = a, m = minds) => moodAt(m.load(d, cfg), now, cfg).sad;
const settled = (ms = 5) => new Promise((ok) => setTimeout(ok, ms));
const set = (v: number, d = a) => minds.change(d, cfg, (m, t) => setValues(m, { m: { sad: v } }, t, cfg));

beforeEach(() => {
  sql = memory();
  now = 1_700_000_000_000;
  minds = open();
});

describe("a daemon's mind", () => {
  it('is at its nature until something moves it, and nothing is kept till then', () => {
    expect(minds.load(a, cfg)).toEqual(newMind(a.base, now));
    expect(sql.all('SELECT * FROM minds')).toEqual([]);
  });

  it('is there when the app is opened again, and is its own', () => {
    set(6);
    expect(sad(a, open())).toBe(6);
    expect(sad(b, open())).toBe(b.base.m.sad);
  });

  it('is settled on being looked at: time with the app closed counts', () => {
    minds.change(a, cfg, (m, t) => ({ ...push(setValues(m, { p: { N: 10 }, m: { sad: 10 } }, t, cfg), { sad: 1 }, 'Sam left', false, t, cfg) }));
    now += 8 * HOUR;
    const mind = open().load(a, cfg);
    expect(mind.seen).toBe(now);
    expect(mind.extreme.length + Object.keys(mind.drifted).length).toBeGreaterThan(0);
    expect(JSON.parse(sql.all<{ mind: string }>('SELECT mind FROM minds')[0].mind)).toEqual(mind);
  });

  it.each(['', '{', 'null', '[]', '7', '"x"', '{}', '{"base":{}}', '{"base":{"p":{},"m":null}}', '{"base":{"p":{"O":"x"},"m":{}}}'])('that cannot be read is begun afresh: %s', (bad) => {
    set(6);
    sql.run('UPDATE minds SET mind = ?', bad);
    expect(minds.load(a, cfg)).toEqual(newMind(a.base, now));
    set(3);
    expect(sad()).toBe(3);
  });

  it('that is only partly damaged keeps the rest', () => {
    set(6);
    const kept = JSON.parse(sql.all<{ mind: string }>('SELECT mind FROM minds')[0].mind) as Mind;
    sql.run('UPDATE minds SET mind = ?', JSON.stringify({ ...kept, thought: 5, extreme: [null], drifted: 'x', seen: 'x' }));
    expect(sad()).toBe(6);
  });

  it('can still be talked with when the phone cannot read or keep it', () => {
    set(6);
    const broken = new Minds({ ...sql, run: () => { throw new Error('full'); } }, () => now);
    expect(sad(a, broken)).toBe(6);
    expect(() => broken.change(a, cfg, (m) => m)).toThrow();
    const unread = new Minds({ ...sql, all: () => { throw new Error('disk'); } }, () => now);
    expect(unread.load(a, cfg)).toEqual(newMind(a.base, now));
    expect(() => unread.change(a, cfg, (m) => m)).toThrow(); // what it can't read, it doesn't write over
    expect(sad()).toBe(6);
  });

  it('goes back to its nature: one, or all of them', () => {
    set(6);
    set(6, b);
    minds.calm(a, cfg);
    expect([sad(a), sad(b)]).toEqual([a.base.m.sad, 6]);
    sql.run('INSERT INTO minds (daemon, mind) VALUES (2, ?)', '{');
    minds.calmAll();
    expect(sad(b)).toBe(b.base.m.sad);
  });

  it('is told of when it changes, and not when it is looked at', () => {
    const before = minds.rounds();
    let told = 0;
    const off = minds.subscribe(() => { told++; });
    set(2);
    minds.load(a, cfg);
    expect([told, minds.rounds()]).toEqual([1, before + 1]);
    minds.wake();
    expect(told).toBe(2);
    off();
  });
});

describe('talk moves it', () => {
  type Scoring = { system: string, say: (shifts: object, rest?: object) => void };
  let asked: Scoring[];
  const ask: AskMind = (q) => new Promise((ok) => asked.push({ system: q.system, say: (shifts, rest) => ok({ text: JSON.stringify({ shifts, why: '', resolved: false, ...rest }), by: 'tiiny' }) }));
  const move = (d = a, said = 'x') => talkMoves(ask, { minds, daemon: d, said, answered: 'y', cfg: () => cfg });
  const plain = (d: typeof a) => minds.change(d, cfg, (m, t) => setValues(m, { p: { N: 0 }, m: { sad: 0, glad: 0 } }, t, cfg));
  const baseOf = (d: typeof a) => ({ ...d, base: { ...d.base, m: { ...d.base.m, sad: 0, glad: 0 } } });
  beforeEach(() => {
    asked = [];
    minds.load(baseOf(a), cfg);
    plain(a);
    plain(b);
  });

  it('two messages at once: neither loses the other', async () => {
    const both = [move(), move()];
    asked[1].say({ sad: 1 });
    await settled();
    asked[0].say({ sad: 2 });
    await Promise.all(both);
    expect(sad()).toBe(3);
  });

  it('a slider moved meanwhile is not undone', async () => {
    const going = move();
    minds.change(a, cfg, (m, t) => setValues(m, { m: { glad: 5 } }, t, cfg));
    asked[0].say({ sad: 2 });
    await going;
    const mood = moodAt(minds.load(a, cfg), now, cfg);
    expect([mood.sad, mood.glad]).toEqual([2, 5]);
  });

  it('it belongs to the daemon it was asked of, whichever is talked with by then', async () => {
    const going = [move(a), move(b)];
    asked[0].say({ sad: 2 });
    asked[1].say({ sad: -1 });
    await Promise.all(going);
    expect([sad(a), sad(b)]).toEqual([2, -1]);
  });

  it('a score that makes no sense changes nothing', async () => {
    const going = move();
    asked[0].say({ love: 3 });
    await going;
    expect(sad()).toBe(0);
  });

  it('talking one thought through does not end another that came meanwhile', async () => {
    const stick = (why: string) => minds.change(a, cfg, (m, t) => push(setValues(m, { p: { N: 10 }, m: { sad: 9, mad: 9 } }, t, cfg), why === 'one' ? { sad: 1 } : { mad: 1 }, why, false, t, cfg));
    stick('one');
    const one = move();
    expect(asked[0].system).toContain('"one"');
    stick('two');
    asked[0].say({}, { resolved: true });
    await one;
    expect(minds.load(a, cfg).thought?.why).toBe('two');
    const two = move();
    asked[1].say({}, { resolved: true });
    await two;
    expect(minds.load(a, cfg).thought).toBeNull();
  });

  it('nothing is asked when talk is set not to move it', async () => {
    await talkMoves(ask, { minds, daemon: a, said: 'x', answered: 'y', cfg: () => ({ ...cfg, strength: 0 }) });
    expect(asked).toEqual([]);
  });

  it('a phone that cannot keep it is no trouble to the chat', async () => {
    const full = new Minds({ ...sql, run: () => { throw new Error('full'); } }, () => now);
    const going = talkMoves(ask, { minds: full, daemon: a, said: 'x', answered: 'y', cfg: () => cfg });
    asked[0].say({ sad: 2 });
    await expect(going).resolves.toBeUndefined();
  });
});

describe('in a chat', () => {
  let chats: Chats;
  let answers: Answers;
  let thread: number;
  let heard: [string, string][];
  const answering = (ask: AskMind): How => ({ ask, system: '', model: '', onAnswered: (said, answered) => { heard.push([said, answered]); shown.push(chats.messages(thread).at(-1)!.state, answers.live(thread) === null); } });
  let shown: unknown[];
  beforeEach(() => {
    chats = new Chats(sql);
    answers = new Answers(chats);
    thread = chats.newThread({ mode: 'daemons', daemon: '343', title: '', model: '' });
    heard = [];
    shown = [];
  });

  it('the reply is on the screen, whole, before scoring starts', async () => {
    const order: string[] = [];
    answers.subscribe(() => { if (!answers.live(thread)) order.push('shown'); });
    answers.send(thread, 'Hi', { ...answering(async () => ({ text: 'Hello.', by: 'tiiny' })), onAnswered: () => order.push(`scored ${chats.messages(thread).at(-1)!.state}`) });
    await settled();
    expect(order).toEqual(['shown', 'scored whole']);
  });

  it('only a whole answer is scored, with what it answered; a failed, stopped or empty one is not', async () => {
    const said = async (ask: AskMind, stop = false) => {
      answers.send(thread, 'Hi', answering(ask));
      if (stop) answers.stop(thread);
      await settled();
    };
    await said(async (_, say) => { say({ text: 'Hel' }); throw new Error('cut'); });
    await said(async () => ({ text: ' ', by: 'tiiny' }));
    await said((_, say) => { say({ text: 'Hel' }); return new Promise(() => {}); }, true);
    expect(heard).toEqual([]);
    answers.retry(thread, answering(async () => ({ text: 'Hello.', by: 'tiiny' })));
    await settled();
    expect(heard).toHaveLength(1);
    expect(heard[0][1]).toBe('Hello.');
    expect(heard[0][0]).toMatch(/Hi$/);
    expect(shown).toEqual(['whole', true]);
  });

  it('an answer the phone could not keep is not scored', async () => {
    chats.saveMessage = () => { throw new Error('full'); };
    answers.send(thread, 'Hi', answering(async () => ({ text: 'Hello.', by: 'tiiny' })));
    await settled();
    expect(heard).toEqual([]);
  });

  it('goes on when scoring breaks, or nobody can be asked to', async () => {
    const throws = { ...answering(async () => ({ text: 'Hello.', by: 'tiiny' })), onAnswered: () => { throw new Error('x'); } };
    answers.send(thread, 'Hi', throws);
    await settled();
    answers.send(thread, 'Hi again', { ...throws, onAnswered: () => { void talkMoves(async () => { throw new Error('gone'); }, { minds, daemon: a, said: 'x', answered: 'y', cfg: () => cfg }); } });
    await settled();
    expect(chats.messages(thread).map((m) => m.state)).toEqual(['whole', 'whole', 'whole', 'whole']);
  });
});
