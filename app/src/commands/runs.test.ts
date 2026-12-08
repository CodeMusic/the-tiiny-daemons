import { beforeEach, describe, expect, it } from 'vitest';
import { Answers } from '../chat/answers';
import type { Question } from '../minds/ask';
import { GatewayError, type Arriving, type Job } from '../net/gateway';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import { Runs, shownAs, type Files } from './runs';

let sql: Sql;
let chats: Chats;
let runs: Runs;
let thread: number;
let disk: Map<string, number[]>; // a file's bytes
let asked: string[];
let job: () => Job | Promise<Job>;
let file: () => Arriving | Promise<Arriving>;

const JOB: Job = { id: 'j1', kind: 'command', state: 'making', progress: 0, by: '', text: '', mime: '', error: null };
const done = (text: string, mime = ''): Job => ({ ...JOB, state: 'done', progress: 1, text, mime });
const sent = (pieces: number[][], length = pieces.flat().length): Arriving => ({
  mind: null, type: '', length,
  body: new ReadableStream({ start(c) { for (const p of pieces) c.enqueue(new Uint8Array(p)); c.close(); } }),
});
const home = { job: async (id: string) => { asked.push(`job ${id}`); return job(); }, jobFile: async (id: string) => { asked.push(`file ${id}`); return file(); } };
const files: Files = {
  make: (name) => {
    disk.set(name, []);
    return { write: (b) => { disk.get(name)!.push(...b); }, close: () => {} };
  },
  remove: (name) => { disk.delete(name); },
  names: () => [...disk.keys()],
};
const open = () => new Runs(chats, files, { pauseMs: 1, mostMs: 5, idleMs: 30 });
const settle = (ms = 25) => new Promise((ok) => setTimeout(ok, ms));
const begin = (start: () => Promise<Job> = async () => JOB) => {
  runs.begin(thread, 'movie night', 'Movie', start);
  return chats.messages(thread).at(-1)!.id;
};
const kept = (id: number) => ({ ...chats.run(id)!, text: chats.messages(thread).find((m) => m.id === id)!.text });

beforeEach(() => {
  sql = memory();
  chats = new Chats(sql);
  thread = chats.newThread({ mode: 'regular', title: '', model: '' });
  disk = new Map();
  asked = [];
  job = () => JOB;
  file = () => sent([[1, 2], [3]]);
  runs = open();
});

describe('a command that is run', () => {
  it('is in the conversation at once, and as what was asked and what came', async () => {
    let answer = (_: Job) => {};
    const id = begin(() => new Promise((ok) => { answer = ok; }));
    expect(chats.messages(thread)).toMatchObject([{ role: 'asked', text: 'movie night' }, { role: 'ran', id, text: '' }]);
    expect(kept(id)).toMatchObject({ name: 'Movie', state: 'starting', job: '' });
    answer(JOB);
    await settle();
    expect(kept(id)).toMatchObject({ state: 'going', job: 'j1' });
  });

  it('is asked after until it is done, then no more', async () => {
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect(asked.length).toBeGreaterThan(1);
    job = () => done('The lights are dim.');
    await settle();
    expect(kept(id)).toMatchObject({ state: 'done', text: 'The lights are dim.', file: '' });
    const n = asked.length;
    await settle();
    expect(asked.length).toBe(n);
  });

  it('says how far it is, the same thing until there is more to say', async () => {
    job = () => ({ ...JOB, progress: 0.5 });
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect(runs.seen(id)).toEqual({ progress: 0.5, waiting: false, away: false });
    const was = runs.seen(id);
    await settle();
    expect(runs.seen(id)).toBe(was);
    job = () => ({ ...JOB, state: 'queued' });
    await settle();
    expect(runs.seen(id)).toMatchObject({ waiting: true });
  });

  it('that failed says why', async () => {
    job = () => ({ ...JOB, state: 'failed', error: 'the script took too long, so it was stopped' });
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect(kept(id).state).toBe('failed');
    expect(kept(id).why).toContain('the script took too long, so it was stopped');
  });

  it('that the home computer would not begin says why, and is never asked for twice', async () => {
    let starts = 0;
    const fails = (e: Error) => begin(async () => { starts++; throw e; });
    const ids = [new GatewayError(0, ''), new GatewayError(403, ''), new GatewayError(404, ''), new GatewayError(409, ''), new GatewayError(429, ''), new GatewayError(504, ''), new Error('x')].map(fails);
    runs.look(thread, home);
    await settle();
    expect(starts).toBe(ids.length);
    expect(asked).toEqual([]);
    for (const id of ids) expect(kept(id)).toMatchObject({ state: 'failed', why: expect.stringMatching(/\.$/) });
    for (const i of [0, 5]) expect(kept(ids[i]).why).toMatch(/may or may not/); // no answer is not a no
  });

  it.each([undefined, '', 5])('begun with no id to ask after it by (%s) is over: it may or may not have run', async (id) => {
    for (const state of ['making', 'done'] as const) {
      const run = begin(async () => ({ ...JOB, state, id } as Job));
      runs.look(thread, home);
      await settle();
      expect(kept(run)).toMatchObject({ state: 'failed', why: expect.stringMatching(/may or may not/) });
    }
    expect(asked).toEqual([]);
  });

  it('is only asked after while its conversation is looked at', async () => {
    begin();
    await settle();
    expect(asked).toEqual([]);
    const away = runs.look(thread, home);
    await settle();
    away();
    await settle(5);
    const n = asked.length;
    expect(n).toBeGreaterThan(0);
    await settle();
    expect(asked.length).toBe(n);
    const other = chats.newThread({ mode: 'regular', title: '', model: '' });
    runs.look(other, home);
    await settle();
    expect(asked.length).toBe(n);
  });

  it('goes on being asked after when home cannot be reached, and says so meanwhile', async () => {
    const id = begin();
    job = () => { throw new GatewayError(0, ''); };
    runs.look(thread, home);
    await settle();
    expect(kept(id).state).toBe('going');
    expect(runs.seen(id)).toMatchObject({ away: true });
    job = () => done('Done.');
    await settle();
    expect(kept(id)).toMatchObject({ state: 'done', text: 'Done.' });
  });

  it("that home no longer knows is over; any other 404, such as a tunnel's, is not", async () => {
    const id = begin();
    job = () => { throw new GatewayError(404, 'the gateway answered 404'); };
    runs.look(thread, home);
    await settle();
    expect(kept(id).state).toBe('going');
    job = () => { throw new GatewayError(404, 'no such job'); };
    await settle();
    expect(kept(id)).toMatchObject({ state: 'failed', why: expect.stringMatching(/no longer/) });
  });

  it('never goes with what is sent to a model, nor what came back, and is never what Try again is for', async () => {
    const answers = new Answers(chats);
    const questions: Question[] = [];
    const how = { system: '', model: '', ask: async (q: Question) => { questions.push(q); throw new Error('cut'); } };
    job = () => done('A secret of the house.');
    begin();
    runs.look(thread, home);
    answers.send(thread, 'Hello', how);
    await settle();
    expect(questions[0].messages).toEqual([{ role: 'user', content: 'Hello' }]);
    begin();
    answers.retry(thread, how);
    await settle();
    answers.send(thread, 'Again', how);
    expect(questions[1].messages).toEqual([{ role: 'user', content: 'Hello\n\nAgain' }]);
    expect(questions).toHaveLength(2);
  });
});

describe('being done', () => {
  it('is told of once, though two looks hear of it, and what was shown stays', async () => {
    const told: number[] = [];
    runs.onDone((m) => told.push(m));
    const id = begin();
    const replies: ((j: Job) => void)[] = [];
    job = () => new Promise((ok) => replies.push(ok));
    const leave = runs.look(thread, home);
    await settle();
    leave();
    runs.look(thread, home);
    await settle();
    expect(replies).toHaveLength(2);
    replies[0](done('One.'));
    await settle();
    replies[1](done('Two.'));
    await settle();
    expect(told).toEqual([id]);
    expect(kept(id).text).toBe('One.');
  });
});

describe('the app closed part way', () => {
  it('finds it again by its id, and carries on', async () => {
    const id = begin();
    await settle();
    chats = new Chats(sql);
    runs = open();
    job = () => done('Done.');
    runs.look(thread, home);
    await settle();
    expect(asked).toEqual(['job j1']);
    expect(kept(id)).toMatchObject({ state: 'done', text: 'Done.' });
  });

  it('before home had answered, it does not ask again: it says it cannot tell', async () => {
    const id = begin(() => new Promise(() => {}));
    runs.look(thread, home);
    await settle();
    expect(kept(id).state).toBe('starting'); // still hoped for
    chats = new Chats(sql);
    runs = open();
    runs.look(thread, home);
    await settle();
    expect(kept(id)).toMatchObject({ state: 'failed', why: expect.stringMatching(/may or may not/) });
    expect(asked).toEqual([]);
  });

  it('before its file had come, fetches it', async () => {
    const id = begin();
    await settle();
    chats.saveRun(id, { state: 'done', mime: 'image/png' });
    runs = open();
    runs.look(thread, home);
    await settle();
    expect(asked).toEqual(['file j1']);
    expect(kept(id).file).toBe(`${id}.png`);
  });
});

describe('what it made', () => {
  it.each([['image/png', 'picture', 'png'], ['image/jpeg', 'picture', 'jpg'], ['audio/mpeg', 'sound', 'mp3'], ['audio/wav', 'sound', 'wav'], ['video/mp4', 'video', 'mp4'], ['video/quicktime', 'video', 'mov']])('%s is fetched once, kept, and shown as a %s', async (mime, kind, ext) => {
    job = () => done('Here.', mime);
    const id = begin();
    runs.look(thread, home);
    runs.look(thread, home);
    await settle();
    expect(kept(id)).toMatchObject({ state: 'done', text: 'Here.', mime, file: `${id}.${ext}`, why: '' });
    expect(disk.get(`${id}.${ext}`)).toEqual([1, 2, 3]);
    expect(asked.filter((a) => a.startsWith('file'))).toEqual(['file j1']);
    expect(shownAs(mime)).toBe(kind);
  });

  it('of a kind not known is not fetched at all', async () => {
    for (const mime of ['text/html', 'image/svg+xml', 'application/pdf', 'constructor', '__proto__']) {
      expect(shownAs(mime), mime).toBeNull();
      job = () => done('', mime);
      begin();
    }
    runs.look(thread, home);
    await settle();
    expect(asked.some((a) => a.startsWith('file'))).toBe(false);
    expect(disk.size).toBe(0);
  });

  it('that is gone from home says so', async () => {
    job = () => done('Here.', 'image/png');
    file = () => { throw new GatewayError(404, 'no such file'); };
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect(kept(id)).toMatchObject({ state: 'done', text: 'Here.', file: '', why: expect.stringMatching(/no longer/) });
    expect(asked.filter((a) => a.startsWith('file'))).toHaveLength(1);
  });

  it('cut short, or gone quiet, is not kept; after a few tries it waits for the app to be opened again', async () => {
    job = () => done('Here.', 'image/png');
    file = () => sent([[1]], 3);
    const id = begin();
    runs.look(thread, home);
    await settle(60);
    expect(asked.filter((a) => a.startsWith('file'))).toHaveLength(3);
    expect(disk.size).toBe(0);
    expect(kept(id).file).toBe('');
    expect(runs.seen(id)?.unfetched).toBe(true);
    file = () => ({ mind: null, type: '', length: 3, body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); } }) });
    runs = open();
    const away = runs.look(thread, home);
    await settle(150);
    expect(disk.size).toBe(0);
    away();
    file = () => sent([[1, 2, 3]]);
    runs = open();
    runs.look(thread, home);
    await settle();
    expect(kept(id).file).toBe(`${id}.png`);
  });

  it('that could not be fetched is tried again on coming back, and not before', async () => {
    job = () => done('Here.', 'image/png');
    file = () => sent([[1]], 3);
    const id = begin();
    const away = runs.look(thread, home);
    await settle(60);
    runs.look(thread, home); // not a return: it was being looked at
    await settle(60);
    expect(asked.filter((a) => a.startsWith('file'))).toHaveLength(3);
    expect(runs.seen(id)?.unfetched).toBe(true);
    away();
    runs.look(chats.newThread({ mode: 'regular', title: '', model: '' }), home)();
    let send = (_: Arriving) => {};
    file = () => new Promise((ok) => { send = ok; });
    runs.look(thread, home);
    await settle();
    expect(runs.seen(id)?.unfetched).toBeFalsy(); // it is coming
    send(sent([[1, 2, 3]]));
    await settle();
    expect(kept(id).file).toBe(`${id}.png`);
  });

  it('goes with its conversation, even if it was still coming', async () => {
    job = () => done('Here.', 'image/png');
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect(disk.size).toBe(1);
    let send = (_: Arriving) => {};
    file = () => new Promise((ok) => { send = ok; });
    begin();
    await settle();
    runs.forget(thread);
    expect(disk.size).toBe(0);
    expect(chats.run(id)).toBeNull();
    send(sent([[1]]));
    await settle();
    expect(disk.size).toBe(0);
    expect(sql.all('SELECT * FROM runs')).toEqual([]);
  });

  it('left behind by nothing that is kept is cleared away when the app opens', async () => {
    const id = begin();
    await settle();
    chats.saveRun(id, { state: 'done', mime: 'image/png', file: `${id}.png` });
    disk.set(`${id}.png`, [1]);
    disk.set('99.mp4', [1]);
    open().tidy();
    expect([...disk.keys()]).toEqual([`${id}.png`]);
  });

  it('that is gone, as on an iPhone put back from a backup, is fetched again, or said to be gone', async () => {
    const id = begin();
    await settle();
    chats.saveRun(id, { state: 'done', mime: 'image/png', file: `${id}.png` });
    open().tidy();
    expect(chats.run(id)).toMatchObject({ state: 'done', file: '', why: '' });
  });
});
