import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NoSong } from '../song/finish';
import { GatewayError, type Arriving, type Job } from '../net/gateway';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import { NoWords } from '../song/full';
import { Runs, shownAs, type Files } from './runs';

const JOB: Job = { id: 'j1', kind: 'song', state: 'making', progress: 0, by: '', text: '', mime: '', error: null };
const done = (text = 'song', mime = 'audio/wav'): Job => ({ ...JOB, state: 'done', text, mime });
const SONG = { daemon: 343, title: 'Rain', style: 'slow', lyrics: 'rain\nrain', times: 2 };
const sent = (bytes: number[]): Arriving => ({ mind: null, type: '', length: bytes.length, body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(bytes)); c.close(); } }) });

let sql: Sql;
let chats: Chats;
let runs: Runs;
let thread: number;
let disk: Map<string, number[]>;
let asked: string[];
let job: () => Job | Promise<Job>;
let file: () => Arriving;
let finish: (made: string, name: string) => Promise<Uint8Array | null>;
let byRequest: () => Job | Promise<Job>;
const home = { job: async (id: string) => { asked.push(`job ${id}`); return id.startsWith('asked-') ? byRequest() : job(); }, jobFile: async (id: string) => { asked.push(`file ${id}`); return file(); } };
const files: Files = {
  make: (name) => { disk.set(name, []); return { write: (b) => { disk.get(name)!.push(...b); }, close: () => {} }; },
  remove: (name) => { disk.delete(name); },
  names: () => [...disk.keys()],
};
const open = (most = {}) => new Runs(chats, files, { pauseMs: 1, mostMs: 5, idleMs: 30, finish: (song, name) => finish(song.made, name), ...most });
const settle = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
const begin = (start: (request: string) => Promise<Job> = async () => JOB) => {
  runs.begin(thread, 'sing me a song', 'Make a song', start, SONG);
  return chats.messages(thread).at(-1)!.id;
};
const kept = (id: number) => ({ ...chats.run(id)!, text: chats.messages(thread).find((m) => m.id === id)!.text });

beforeEach(() => {
  sql = memory();
  chats = new Chats(sql);
  thread = chats.newThread({ mode: 'daemons', daemon: '343', title: '', model: '' });
  disk = new Map();
  asked = [];
  job = () => done();
  byRequest = () => { throw new GatewayError(404, 'no such job'); };
  file = () => sent([1, 2, 3]);
  finish = async () => null;
  runs = open();
});

describe('a song', () => {
  it('is kept from the first, with its words', () => {
    const id = begin();
    expect(chats.song(id)).toEqual({ message: id, ...SONG, request: expect.stringMatching(/^[0-9a-f]{32}$/), made: '', bytes: 0 });
    expect(chats.song(begin())!.request).not.toBe(chats.song(id)!.request);
    expect(chats.songs(thread)[0]).toEqual(chats.song(id));
    expect(chats.messages(thread).slice(0, 2)).toMatchObject([{ role: 'asked', text: 'sing me a song' }, { role: 'ran', text: '' }]);
  });

  it('comes back as a sound, and what made it is nobody\'s words', async () => {
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect(kept(id)).toMatchObject({ state: 'done', text: '', file: `${id}.wav`, why: '' });
    expect(chats.song(id)).toMatchObject({ made: 'song', bytes: 3 });
  });

  it('that is the voice alone is finished here, and only that is kept', async () => {
    const was: unknown[] = [];
    finish = async (made, name) => { was.push(made, name, disk.get(name)); return new Uint8Array([9, 9]); };
    job = () => done('voice', 'audio/mp4');
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect(was).toEqual(['voice', `${id}.m4a`, [1, 2, 3]]);
    expect(kept(id)).toMatchObject({ state: 'done', file: `${id}-sung.wav`, mime: 'audio/wav' });
    expect([...disk]).toEqual([[`${id}-sung.wav`, [9, 9]]]);
    expect(chats.song(id)!.bytes).toBe(2);
  });

  it('is found again when the app was closed midway, and made once', async () => {
    let starts = 0;
    job = () => JOB;
    const id = begin(async () => { starts++; return JOB; });
    const off = runs.look(thread, home);
    await settle();
    off();
    runs = open();
    job = () => done();
    runs.look(thread, home);
    runs.look(thread, home);
    await settle();
    expect(kept(id)).toMatchObject({ state: 'done', file: `${id}.wav` });
    expect(starts).toBe(1);
    expect(asked.filter((a) => a.startsWith('file'))).toHaveLength(1);
  });

  it('is not lost to a moment with no answer', async () => {
    let n = 0;
    job = () => { if (n++ < 3) throw new GatewayError(n === 1 ? 0 : 502, ''); return done(); };
    const id = begin();
    runs.look(thread, home);
    await settle(60);
    expect(kept(id)).toMatchObject({ state: 'done', file: `${id}.wav` });
  });

  it.each(['silent', 'unreadable'] as const)('with nothing sung in it is a failure (%s), and says so', async (how) => {
    finish = async () => { throw new NoSong(how); };
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect(kept(id)).toMatchObject({ state: 'failed', file: '', why: expect.stringMatching(how === 'silent' ? /without.*sing/ : /play/) });
    expect([...disk]).toEqual([]);
    const n = asked.length;
    await settle();
    expect(asked.length).toBe(n);
  });

  it('that comes as something else is a failure', async () => {
    job = () => done('song', 'image/png');
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect(kept(id)).toMatchObject({ state: 'failed', why: expect.stringMatching(/play/) });
  });

  it('says what went wrong as of a song, not a command', async () => {
    const fails = (e: Error) => begin(async () => { throw e; });
    const ids = [new GatewayError(0, ''), new GatewayError(504, ''), new GatewayError(400, ''), new GatewayError(429, ''), new NoWords(), new Error('x')].map(fails);
    ids.push(begin(async () => ({ ...JOB, state: 'failed', error: 'no mind could make the song' })), begin(async () => ({ ...JOB, state: 'failed', error: null })));
    job = () => { throw new GatewayError(404, 'no such job'); };
    const gone = begin();
    runs.look(thread, home);
    await settle(60);
    for (const id of [...ids, gone]) {
      expect(kept(id)).toMatchObject({ state: 'failed', why: expect.stringMatching(/song|busy/) });
      expect(kept(id).why).not.toMatch(/command|mind|\d/);
    }
  });

  describe('asked for, with no answer to that', () => {
    const lost = [['closed', () => new Promise<never>(() => {})], ['cut off', async () => { throw new GatewayError(0, ''); }], ['too slow', async () => { throw new GatewayError(504, ''); }]] as const;

    it.each(lost)('is found by the name it was asked for under, and is made once (%s)', async (how, start) => {
      let starts = 0;
      let named = '';
      const id = begin((request) => { starts++; named = request; return start(); });
      await settle(5);
      expect(named).toBe(chats.song(id)!.request);
      if (how === 'closed') runs = open();
      let n = 0;
      byRequest = () => { if (n++ < 1) throw new GatewayError(0, ''); return JOB; };
      runs.look(thread, home);
      await settle(60);
      expect(starts).toBe(1);
      expect(asked[0]).toBe(`job asked-${named}`);
      expect(asked).toContain('job j1');
      expect(kept(id)).toMatchObject({ state: 'done', job: 'j1', file: `${id}.wav` });
    });

    it.each(lost)('that never got there says so, once that is sure, and is not asked for again (%s)', async (how, start) => {
      let starts = 0;
      const id = begin(() => { starts++; return start(); });
      await settle(5);
      if (how === 'closed') runs = open();
      runs.look(thread, home);
      await settle(60);
      expect(kept(id)).toMatchObject({ state: 'failed', why: expect.stringMatching(/song didn't reach/) });
      expect(asked.length).toBe(3);
      expect(starts).toBe(1);
    });

    it('is waited for while home is away', async () => {
      byRequest = () => { throw new GatewayError(0, ''); };
      const id = begin(async () => { throw new GatewayError(0, ''); });
      const off = runs.look(thread, home);
      await settle(60);
      off();
      expect(kept(id).state).toBe('starting');
      expect(runs.seen(id)).toMatchObject({ away: true });
    });

    it('a command is not', async () => {
      runs.begin(thread, 'x', 'Beep', async () => { throw new GatewayError(0, ''); });
      runs.look(thread, home);
      await settle();
      expect([chats.runs(thread)[0].state, asked]).toEqual(['failed', []]);
    });
  });

  it('goes with its conversation', async () => {
    const id = begin();
    runs.look(thread, home);
    await settle();
    runs.forget(thread);
    expect(chats.song(id)).toBe(null);
    expect([...disk]).toEqual([]);
  });

  it('deleted as it is finished leaves nothing', async () => {
    finish = async () => { runs.forget(thread); return new Uint8Array([9]); };
    const id = begin();
    runs.look(thread, home);
    await settle();
    expect([chats.song(id), chats.run(id), ...disk]).toEqual([null, null]);
  });
});

describe('songs kept', () => {
  const three = async (most: object) => {
    runs = open(most);
    const ids = [begin(), begin(), begin()];
    runs.look(thread, home);
    await settle(60);
    return ids;
  };
  it('are so many: the oldest are cleared away, and say so, with their words still there', async () => {
    const ids = await three({ songs: 2 });
    expect(ids.map((id) => kept(id).state)).toEqual(['failed', 'done', 'done']);
    expect(kept(ids[0])).toMatchObject({ file: '', why: expect.stringMatching(/room/) });
    expect(chats.song(ids[0])).toMatchObject({ lyrics: SONG.lyrics });
    expect(disk.size).toBe(2);
  });
  it('and take up so much, but the newest is always kept', async () => {
    const ids = await three({ songBytes: 1 });
    expect(ids.map((id) => kept(id).state)).toEqual(['failed', 'failed', 'done']);
  });
  it('are not what a command sent', async () => {
    runs = open({ songs: 1 });
    runs.begin(thread, 'x', 'Beep', async () => done(''));
    await settle();
    await three({ songs: 1 });
    expect(kept(chats.messages(thread)[1].id)).toMatchObject({ state: 'done', file: expect.stringMatching(/wav/) });
  });
});

it('every kind of sound that iOS plays is one', () => {
  for (const mime of ['audio/x-wav', 'audio/wave', 'audio/flac', 'audio/x-m4a', 'audio/aac']) expect(shownAs(mime)).toBe('sound');
});

it('an older phone has nowhere for songs, until it does', () => {
  sql.exec('DROP TABLE songs; PRAGMA user_version = 2');
  expect(new Chats(sql).songs(thread)).toEqual([]);
});

it('songs kept before they had names of their own are still there', () => {
  sql.exec('ALTER TABLE songs DROP COLUMN request');
  sql.run("INSERT INTO songs (message, daemon, title, style, lyrics, times, made, bytes) VALUES (9, 1, 'T', '', 'la', 1, 'song', 3)");
  expect(new Chats(sql).song(9)).toMatchObject({ title: 'T', request: '' });
});
