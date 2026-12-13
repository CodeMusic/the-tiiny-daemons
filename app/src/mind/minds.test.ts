import { beforeEach, describe, expect, it } from 'vitest';
import { Answers, type How } from '../chat/answers';
import { daemonOf } from '../daemons/catalog';
import type { AskMind } from '../minds/ask';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import { askMinds } from '../minds/chain';
import { Gateway } from '../net/gateway';
import { Minds, talkMoves } from './minds';
import { Scoring } from './scoring';
import { mindNew, mindPush, mindRead, mindSetValues as setValues } from './core';
import { DEFAULT_MIND, type Axis, type Mind, type MindConfig, type Nature } from './types';

// T-831: the store keeps ONE MIND's core; these read and move it as the old rules' names did
const newMind = (base: { p: Nature }, now: number) => mindNew(base.p, now);
const moodAt = (m: Mind, now: number, c: MindConfig) => mindRead(m, now, c).mood;
const push = (m: Mind, shifts: Partial<Record<Axis, number>>, why: string, resolved: boolean, at: number, c: MindConfig) => mindPush(m, { kind: 'test', at, shifts, why, resolved }, at, c);
const rest = (d: { base: { p: Nature } }) => mindRead(mindNew(d.base.p, 0), 0, cfg).base;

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
    expect(sad(b, open())).toBe(rest(b).sad);
  });

  it('is settled on being looked at: time with the app closed counts', () => {
    minds.change(a, cfg, (m, t) => ({ ...push(setValues(m, { p: { N: 10 }, m: { sad: 10 } }, t, cfg), { sad: 1 }, 'Sam left', false, t, cfg) }));
    now += 8 * HOUR;
    const mind = open().load(a, cfg);
    expect(mind.seen).toBe(now);
    expect(mind.extreme.length + Object.keys(mind.drifted).length).toBeGreaterThan(0);
    expect(JSON.parse(sql.all<{ mind: string }>('SELECT mind FROM minds')[0].mind).mind).toEqual(JSON.parse(JSON.stringify(mind)));
  });

  it.each(['', '{', 'null', '[]', '7', '"x"', '{}', '{"base":{}}', '{"base":{"p":{},"m":null}}', '{"mind":{"base":{"p":{"O":"x"},"m":{}}}}', '{"mind":{},"own":5,"set":5}'])('that cannot be read is begun afresh: %s', (bad) => {
    set(6);
    sql.run('UPDATE minds SET mind = ?', bad);
    expect(minds.load(a, cfg)).toEqual(newMind(a.base, now));
    set(3);
    expect(sad()).toBe(3);
  });

  it('that is only partly damaged keeps the rest', () => {
    set(6);
    const kept = JSON.parse(sql.all<{ mind: string }>('SELECT mind FROM minds')[0].mind) as { mind: Mind };
    sql.run('UPDATE minds SET mind = ?', JSON.stringify({ ...kept, mind: { ...kept.mind, thought: 5, extreme: [null], drifted: 'x', seen: 'x' }, own: 5, set: 'x', game: null }));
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
    expect([sad(a), sad(b)]).toEqual([rest(a).sad, 6]);
    sql.run('INSERT INTO minds (daemon, mind) VALUES (2, ?)', '{');
    minds.calmAll(daemonOf, cfg);
    expect(sad(b)).toBe(rest(b).sad);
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
  beforeEach(() => {
    asked = [];
    plain(a);
    plain(b);
  });

  it("goes in as the core's chat: bent by its nature, as the core bends it (T-831)", async () => {
    minds.change(a, cfg, (m, t) => setValues(m, { p: { N: 6 } }, t, cfg));
    const before = minds.load(a, cfg);
    const going = move();
    asked[0].say({ sad: 2 });
    await going;
    const want = mindPush(before, { kind: 'chat', at: now, shifts: { sad: 2 }, why: '', together: true }, now, cfg);
    expect(sad()).toBeCloseTo(mindRead(want, now, cfg).mood.sad);
    expect(sad()).toBeCloseTo(2.6); // 2 x (1 + 6/20)
  });

  it('is multiplied by strength before the core holds it to 3 (T-831)', async () => {
    const twice = { ...cfg, strength: 2 };
    const going = talkMoves(ask, { minds, daemon: a, said: 'x', answered: 'y', cfg: () => twice });
    asked[0].say({ sad: 1, glad: 2 });
    await going;
    expect([sad(), moodAt(minds.load(a, cfg), now, cfg).glad]).toEqual([2, 3]);
  });

  it('any answered exchange is time together, even one that moves nothing (T-831)', async () => {
    now += 8 * HOUR;
    const going = move();
    asked[0].say({});
    await going;
    expect(minds.read(a, cfg).restless).toBe(0);
    now += 8 * HOUR;
    await talkMoves(ask, { minds, daemon: a, said: 'x', answered: 'y', cfg: () => ({ ...cfg, strength: 0 }) });
    expect(minds.read(a, cfg).restless).toBe(0);
  });

  it('is time together: RESTLESS goes (T-831)', async () => {
    now += 8 * HOUR;
    expect(minds.read(a, cfg).restless).toBeGreaterThan(6);
    const going = move();
    asked[0].say({ glad: 1 });
    await going;
    expect(minds.read(a, cfg).restless).toBe(0);
  });

  it('two messages at once: neither loses the other', async () => {
    const both = [move(), move()];
    asked[1].say({ sad: 1 });
    await settled();
    asked[0].say({ sad: 2 });
    await Promise.all(both);
    // both are felt; the second through the memory of the first (T-831, MEMORY-LIT FEELINGS), so a little more than 3
    expect(sad()).toBeGreaterThanOrEqual(3);
    expect(sad()).toBeLessThan(3.5);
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

describe('its nature', () => {
  const zero: Nature = { O: 0, C: 0, E: 0, A: 0, N: 0 };
  const was = { id: 5, base: { p: zero } };
  const is = { id: 5, base: { p: { ...zero, N: 9 } } }; // the game's own, written anew: afraid at rest 3, glad -3
  const mood = (w = is) => moodAt(minds.load(w, cfg), now, cfg);
  const nature = (w = is) => mindRead(minds.load(w, cfg), now, cfg).nature;
  const touch = () => minds.change(was, cfg, (m, t) => setValues(m, { m: { engagement: 4 } }, t, cfg));

  it("is the game's, when the game's changes: each mood fades to its new rest from where it stands, with no jump", () => {
    touch();
    now += HOUR;
    expect(mood()).toMatchObject({ afraid: 0, engagement: 3 });
    now += 2 * HOUR;
    expect(mood().afraid).toBeCloseTo(1.5);
    expect(mood().engagement).toBeCloseTo(1.5); // the core fades it afresh, over the return time, from where it stood
    now += 2 * HOUR;
    expect(mood()).toMatchObject({ afraid: 3, glad: -3, engagement: 0 });
    expect(nature()).toEqual(is.base.p);
  });

  it('an untouched trait follows it, keeping what drift added, within its fence', () => {
    for (const [drift, p] of [[2, 11], [-2, 7], [3, 12]]) {
      minds.forget(was);
      minds.change(was, cfg, (m) => ({ ...m, drift: { ...m.drift, N: drift } }));
      expect(nature().N).toBe(Math.min(10, p));
      expect(nature().N).toBe(Math.min(10, p)); // once
    }
  });

  it('a score that comes first after the change sees it too', () => {
    touch();
    minds.change(is, cfg, (m) => m);
    expect(minds.load(is, cfg).species).toEqual(is.base.p);
  });

  it('a value set by hand stays as it was set: of its nature, or of its personality now', () => {
    minds.setNature(was, cfg, { O: 5 });
    minds.setNature(was, cfg, { C: 2 });
    minds.set(was, cfg, { p: { E: -7 } });
    expect(nature()).toEqual({ O: 5, C: 2, E: -7, A: 0, N: 9 });
  });

  it('as the screen shows it, is not moved by its personality now set by hand (T-831)', () => {
    minds.setNature(was, cfg, { O: 5 });
    minds.set(was, cfg, { p: { A: 9 } });
    expect(minds.nature(is)).toEqual({ ...is.base.p, O: 5 });
    expect(nature().A).toBe(9);
    minds.forget(is);
    expect(minds.nature(is)).toEqual(is.base.p);
  });

  it('keeps only what was set by hand of it, not the rest', () => {
    minds.setNature(was, cfg, { O: 5 });
    minds.set(was, cfg, { p: { E: -7 } });
    const kept = JSON.parse(sql.all<{ mind: string }>('SELECT mind FROM minds')[0].mind);
    expect([kept.v, kept.own, kept.set, kept.game]).toEqual([2, { O: 5 }, { E: -7 }, zero]);
  });

  it("gone back to, is with what was set by hand of its nature; its personality now set by hand is not", () => {
    minds.setNature(was, cfg, { O: 5 });
    minds.set(was, cfg, { p: { E: -7 }, m: { sad: 9 } });
    minds.calm(is, cfg);
    expect(nature()).toEqual({ ...is.base.p, O: 5 });
    expect(mood().sad).toBe(0);
    minds.forget(is);
    expect(minds.load(is, cfg)).toEqual(newMind(is.base, now));
  });

  it('all at once, each goes back to its own, as the game has it now', () => {
    touch();
    minds.calmAll((id) => (id === 5 ? is : null), cfg);
    expect(mood()).toMatchObject({ afraid: 3, engagement: 0 });
  });
});

describe('a mind kept by the build before ONE MIND (T-831)', () => {
  const zeroM = { glad: 0, mad: 0, sad: 0, afraid: 0, companionship: 0, belonging: 0, engagement: 0, excitement: 0 };
  const who = { id: 7, base: { p: { O: 0, C: 0, E: 0, A: 0, N: 2 } } };
  const stamped = (v: Record<string, number>) => Object.fromEntries(Object.entries({ ...zeroM, ...v }).map(([k, x]) => [k, { v: x, at: now - HOUR }]));
  const v1 = (over: object = {}) => JSON.stringify({
    mind: { base: { p: who.base.p, m: { ...zeroM, sad: 1 } }, p: { ...who.base.p, N: 5, O: 7 }, m: stamped({ sad: 7, mad: 4 }), thought: { axis: 'sad', why: 'Sam left', rounds: 2, since: now - HOUR },
      extreme: [], drifted: { N: now - 2 * HOUR }, seen: now - HOUR, ...over },
    own: { p: { A: 3 }, m: { sad: 1 } }, set: ['N'],
  });
  const keptAs = (text: string) => sql.run('INSERT OR REPLACE INTO minds (daemon, mind) VALUES (?, ?)', who.id, text);

  it('is carried over: its moods, thought and drift kept, nothing put back to calm', () => {
    keptAs(v1());
    const m = minds.load(who, cfg);
    expect(m.species).toEqual(who.base.p);
    expect(m.drift).toMatchObject({ N: 3, O: 4 }); // 7 from its nature, fenced at 4
    expect(m.thought).toMatchObject({ axis: 'sad', why: 'Sam left' });
    expect(m.drifted.N).toBe(now - 2 * HOUR);
    const s = mindRead(m, now, cfg);
    expect(s.mood.sad).toBe(7); // held by its thought
    expect(s.mood.mad).toBeCloseTo(3); // 4, an hour of four down to 0
    expect(s.restless).toBe(0); // not left alone since the epoch
  });

  it('keeps its nature set by hand, and drops its moods at rest set by hand', () => {
    keptAs(v1());
    minds.load(who, cfg);
    const kept = JSON.parse(sql.all<{ mind: string }>('SELECT mind FROM minds')[0].mind);
    expect([kept.v, kept.own, kept.set]).toEqual([2, { A: 3 }, {}]);
  });

  it('that cannot be read is calm, and nothing throws', () => {
    for (const bad of ['{"mind":3}', JSON.stringify({ mind: { base: { p: who.base.p, m: 'x' } } }), JSON.stringify({ v: 2, mind: { species: 'x' } })]) {
      keptAs(bad);
      expect(minds.load(who, cfg), bad).toEqual(mindNew(who.base.p, now));
    }
  });

  it('only partly sound, keeps what is', () => {
    keptAs(v1({ thought: 5, extreme: [null], drifted: 'x', seen: 'x', m: { sad: { v: 'x' } } }));
    const m = minds.load(who, cfg);
    expect([m.thought, m.drift.N]).toEqual([null, 3]);
  });
});

describe('one score at a time, after whatever a person is waiting for', () => {
  let waiting: boolean;
  let tell: () => void;
  let scoring: Scoring;
  let begun: number[];
  let ends: (() => void)[];
  const add = (n: number) => scoring.add(() => { begun.push(n); return new Promise((ok) => { ends.push(ok); }); });
  beforeEach(() => {
    waiting = false;
    tell = () => {};
    scoring = new Scoring({ busy: () => waiting, subscribe: (t) => { tell = t; return () => { tell = () => {}; }; } });
    begun = [];
    ends = [];
  });

  it('the next waits for the one before', async () => {
    add(1);
    add(2);
    await settled();
    expect(begun).toEqual([1]);
    ends[0]();
    await settled();
    expect(begun).toEqual([1, 2]);
  });

  it('none begins while a message is being answered', async () => {
    waiting = true;
    add(1);
    await settled();
    tell(); // only more of the answer
    await settled();
    expect(begun).toEqual([]);
    waiting = false;
    tell();
    await settled();
    expect(begun).toEqual([1]);
    add(2);
    waiting = true; // sent while the first was being scored
    ends[0]();
    await settled();
    expect(begun).toEqual([1]);
    waiting = false;
    tell();
    await settled();
    expect(begun).toEqual([1, 2]);
  });

  it('one that breaks does not stop the rest', async () => {
    scoring.add(() => { throw new Error('x'); });
    scoring.add(async () => { throw new Error('x'); });
    add(3);
    await settled();
    expect(begun).toEqual([3]);
  });

  it('in a chat: a second message is answered before the first is scored, both move it, and each score goes only where its message might', async () => {
    const chats = new Chats(sql);
    const answers = new Answers(chats);
    scoring = new Scoring(answers);
    const asked: [string, string, unknown][] = [];
    const replies: (() => void)[] = [];
    const gateway = new Gateway('http://localhost:1', 'k', {
      fetch: async (url, init) => {
        if (url.endsWith('/health')) return new Response('{"ok":true,"gateway":"tiiny-daemons"}');
        const body = JSON.parse(init.body as string);
        const score = body.messages[0].content.includes('JSON');
        asked.push([score ? 'score' : 'chat', (init.headers as Record<string, string>)['X-Allow'], body.max_tokens]);
        if (!score) await new Promise<void>((ok) => replies.push(ok));
        const content = score ? '{"shifts":{"glad":1}}' : 'Hello.';
        return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'X-Mind': 'tiiny' } });
      },
    });
    const thread = chats.newThread({ mode: 'daemons', daemon: '343', title: '', model: '' });
    const say = (world: boolean) => {
      const ask = askMinds(gateway, { home: false, world, phone: false }, null);
      answers.send(thread, 'Hi', { ask, system: 'S', model: '', onAnswered: (said, answered) => { void scoring.add(() => talkMoves(ask, { minds, daemon: a, said, answered, cfg: () => cfg })); } });
    };
    const before = moodAt(minds.load(a, cfg), now, cfg).glad;
    say(true);
    await settled(20);
    replies[0]();
    let sent = false;
    const un = answers.subscribe(() => { if (!answers.busy() && !sent) { sent = true; say(false); } }); // sent the moment it is answered
    await settled(20);
    expect(asked.map(([what]) => what)).toEqual(['chat', 'chat']);
    replies[1]();
    await settled(30);
    un();
    expect(asked).toEqual([['chat', 'world', undefined], ['chat', 'tiiny', undefined], ['score', 'world', expect.any(Number)], ['score', 'tiiny', expect.any(Number)]]);
    // both moved it, the second through the memory of the first (T-831): a little more than 2
    expect(moodAt(minds.load(a, cfg), now, cfg).glad).toBeGreaterThanOrEqual(before + 2);
    expect(moodAt(minds.load(a, cfg), now, cfg).glad).toBeLessThan(before + 2.5);
  });
});
