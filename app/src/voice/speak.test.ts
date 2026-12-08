import { beforeEach, describe, expect, it } from 'vitest';
import type { Files } from '../commands/runs';
import { daemonOf } from '../daemons/catalog';
import { GatewayError } from '../net/gateway';
import { CutOff, within } from '../net/sse';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import type { AskVoice } from './ask';
import { Clips } from './clips';
import { originalVoice, PLAIN_VOICE, Voices } from './recipe';
import { Speaker, type How, type Sound } from './speak';
import { takeTurn } from './turn';

const frost = daemonOf(343)!;
const LONG = Array.from({ length: 4 }, (_, i) => `This is part ${i} of what a DAEMON says, ${'and it goes on '.repeat(13)}to its end.`).join(' ');

let sql: Sql;
let chats: Chats;
let disk: Set<string>;
let clips: Clips;
let voices: Voices;
let speaker: Speaker;
let message: { id: number, text: string };
let log: string[]; // what was asked, played and said, in order
let asked: { input: string, recipe: string, model: string }[];
let phoneSaid: string[];
let reply: (n: number, signal: AbortSignal) => Promise<{ by?: string }>;
let playing: (file: string, signal: AbortSignal) => Promise<void>;
let saying: (signal: AbortSignal) => Promise<void>;

const files: Files = {
  make: (name) => ({ write: () => { disk.add(name); }, close: () => {} }),
  remove: (name) => { disk.delete(name); },
  names: () => [...disk],
};
const pause = (ms: number, signal?: AbortSignal) => within(() => new Promise<void>((ok) => setTimeout(ok, ms)), 1e6, signal);
const sound: Sound = {
  begin: async () => { log.push('begin'); },
  play: async (file, signal) => { if (!disk.has(file)) throw new Error('no file'); log.push('play'); await playing(file, signal); log.push('played'); },
  say: async (text, signal) => { phoneSaid.push(text); log.push('say'); await saying(signal); },
  end: () => { log.push('end'); },
};
const ask: AskVoice = async (input, recipe, model, signal) => {
  asked.push({ input, recipe, model });
  const n = asked.length;
  log.push(`ask ${n}`);
  const { by = 'tiiny' } = await reply(n, signal);
  log.push(`got ${n}`);
  return { audio: new Uint8Array(4), ext: 'wav', by };
};
const how = (part: Partial<How> = {}): How => ({ ask, voice: '', phone: true, ready: async () => 'the-model', ...part });
const speak = (part: Partial<How> = {}, m = message) => speaker.speak(m, frost, how(part));
const say = (text: string) => ({ id: chats.addMessage(1, { role: 'assistant', text, by: '', state: 'whole' }), text });

beforeEach(() => {
  sql = memory();
  chats = new Chats(sql);
  chats.newThread({ mode: 'daemons', title: '', model: '' });
  disk = new Set();
  clips = new Clips(sql, files, 1e6);
  voices = new Voices(sql);
  speaker = new Speaker({ clips, voices, sound });
  message = say('I am a **DAEMON**.');
  log = [];
  asked = [];
  phoneSaid = [];
  reply = async () => ({});
  playing = async () => {};
  saying = async () => {};
});

describe('speaking', () => {
  it('asks the model for the words in its voice, all sayable, and plays them', async () => {
    const seen: unknown[] = [];
    speaker.subscribe(() => seen.push(speaker.doing(message.id)));
    await speak();
    expect(asked).toEqual([{ input: 'I am a Daymon.', recipe: originalVoice(frost), model: 'the-model' }]);
    expect(log).toEqual(['begin', 'ask 1', 'got 1', 'play', 'played', 'end']);
    expect([seen[0], seen.includes('speaking'), seen.at(-1)]).toEqual(['making', true, null]);
    expect(speaker.note(message.id)).toBe(null);
  });
  it('uses the edited recipe, else the companion\'s; with no daemon, a plain one', async () => {
    voices.save(frost, 'Gravel.');
    await speak();
    expect(asked.at(-1)!.recipe).toBe('Gravel.');
    await speaker.speak(say('Hi.'), null, how());
    expect(asked.at(-1)!.recipe).toBe(PLAIN_VOICE);
  });
  it('a replay makes no request, and asks nothing of anybody', async () => {
    await speak();
    let readied = 0;
    await speak({ ready: async () => { readied++; return null; } });
    expect([asked.length, readied]).toEqual([1, 0]);
    expect(log.filter((l) => l === 'played').length).toBe(2);
    speaker = new Speaker({ clips: new Clips(sql, files, 1e6), voices, sound }); // the app opened again
    await speak();
    expect(asked.length).toBe(1);
  });
  it('asks again when its recipe, the words or the voice chosen has changed', async () => {
    await speak();
    voices.save(frost, 'Gravel.');
    await speak();
    expect(asked.length).toBe(2);
    await speak({}, { ...message, text: 'Other words.' });
    expect(asked.length).toBe(3);
    await speak({ voice: 'another' }, { ...message, text: 'Other words.' });
    expect(asked.length).toBe(4);
    expect(disk.size).toBe(1);
  });
  it('not ready: nothing is asked or said', async () => {
    await speak({ ready: async () => null });
    expect([log, speaker.doing(message.id), speaker.note(message.id)]).toEqual([[], null, null]);
  });
  it('with nothing to say, says so', async () => {
    await speak({}, say('```\ncode\n```'));
    expect(log).toEqual([]);
    expect(speaker.note(2)).toMatch(/nothing/i);
  });
});

describe('a long one', () => {
  beforeEach(() => { message = say(LONG); });

  it('plays the first piece while the next is made, one at a time', async () => {
    playing = () => pause(5);
    await speak();
    expect(asked.length).toBeGreaterThan(2);
    expect(log.slice(0, 7)).toEqual(['begin', 'ask 1', 'got 1', 'ask 2', 'play', 'got 2', 'played']);
    for (let n = 2; n <= asked.length; n++) expect(log.indexOf(`ask ${n}`)).toBeGreaterThan(log.indexOf(`got ${n - 1}`));
    expect(asked.map((a) => a.input).join(' ')).toContain('Daymon');
    expect(log.filter((l) => l === 'played').length).toBe(asked.length);
  });
  it('stopped, ends all of it at once', async () => {
    const signals: AbortSignal[] = [];
    reply = async (n, signal) => { signals.push(signal); if (n > 1) await pause(1000, signal); return {}; };
    playing = (_, signal) => pause(1000, signal);
    const all = speak();
    await pause(10);
    speaker.stop();
    expect(speaker.doing(message.id)).toBe(null);
    await all;
    expect(signals.every((s) => s.aborted)).toBe(true);
    const [n, l] = [asked.length, log.length];
    await pause(20);
    expect([asked.length, log.length, phoneSaid, speaker.note(message.id)]).toEqual([n, l, [], null]);
  });
  it('a piece that fails midway: the rest, and only the rest, in the iPhone\'s voice, said to be so', async () => {
    reply = async (n) => { if (n === 3) throw new GatewayError(502, 'x'); return {}; };
    await speak();
    expect(log.filter((l) => l === 'played').length).toBe(2);
    expect(asked.length).toBe(3);
    expect(phoneSaid[0]).toBe(asked[2].input);
    expect(phoneSaid).not.toContain(asked[0].input);
    expect(speaker.note(message.id)).toMatch(/iPhone/);
  });
  it('a replay of it asks only for what had failed', async () => {
    reply = async (n) => { if (n === 3) throw new GatewayError(502, 'x'); return {}; };
    await speak();
    await speak();
    expect(asked[3].input).toBe(asked[2].input);
    expect(speaker.note(message.id)).toBe(null);
  });
});

describe('when the Tiiny cannot', () => {
  it('speaks in the iPhone\'s own voice, sayable too, and says so', async () => {
    reply = async () => { throw new GatewayError(0, 'x'); };
    await speak();
    expect(phoneSaid).toEqual(['I am a Daymon.']);
    expect(speaker.note(message.id)).toMatch(/iPhone/);
    expect(log.slice(0, 2)).toEqual(['begin', 'ask 1']);
    expect(log.at(-1)).toBe('end');
  });
  it('but not if Settings turned that off, nor for a key no longer good', async () => {
    reply = async () => { throw new GatewayError(502, 'x'); };
    await speak({ phone: false });
    expect(speaker.note(message.id)).toMatch(/couldn't/i);
    reply = async () => { throw new GatewayError(401, 'x'); };
    await speak();
    expect(phoneSaid).toEqual([]);
  });
  it('another mind that speaks is named, and is not kept in its place', async () => {
    reply = async () => ({ by: 'Den PC' });
    await speak();
    expect(speaker.note(message.id)).toMatch(/Den PC/);
    expect(disk.size).toBe(0);
    reply = async () => ({});
    await speak();
    expect([asked.length, speaker.note(message.id), disk.size]).toEqual([2, null, 1]);
  });
  it('a sound that cannot be played is the iPhone\'s to say, and is not kept', async () => {
    playing = async () => { throw new Error('broken'); };
    await speak();
    expect([phoneSaid.length, disk.size]).toEqual([1, 0]);
  });
  it('if the iPhone cannot either, says so', async () => {
    reply = async () => { throw new CutOff('silent'); };
    saying = async () => { throw new Error('no'); };
    await speak();
    expect(speaker.note(message.id)).toMatch(/couldn't/i);
    expect(speaker.doing(message.id)).toBe(null);
  });
});

describe('one at a time', () => {
  it('another message stops the first', async () => {
    playing = (_, signal) => pause(1000, signal);
    const other = say('Another.');
    const first = speak();
    await pause(5);
    void speak({}, other);
    await first;
    expect([speaker.doing(message.id), speaker.doing(other.id) !== null]).toEqual([null, true]);
    speaker.stop();
  });
  it('anything else that plays stops it, and it stops anything else; the sound is left to whoever has it', async () => {
    playing = (_, signal) => pause(1000, signal);
    let stopped = 0;
    takeTurn(() => { stopped++; });
    const first = speak();
    await pause(5);
    expect(stopped).toBe(1);
    takeTurn(() => {});
    await first;
    expect([speaker.doing(message.id), log.includes('end')]).toEqual([null, false]);
  });
  it('paused by something else (a call, headphones taken out), it ends, and what was spoken is kept', async () => {
    message = say(LONG);
    playing = async () => { throw new CutOff('stopped'); };
    await speak();
    expect([phoneSaid, speaker.doing(message.id), speaker.note(message.id)]).toEqual([[], null, null]);
    expect(disk.size).toBeGreaterThan(0);
    expect(log.at(-1)).toBe('end');
  });
  it('stopped for another, and "Not now" said to that: the sound is let go of', async () => {
    playing = (_, signal) => pause(1000, signal);
    const first = speak();
    await pause(5);
    const second = speak({ ready: async () => { await pause(20); return null; } }, say('Another.'));
    await Promise.all([first, second]);
    expect(log.filter((l) => l === 'end')).toEqual(['end']);
    expect(log.at(-1)).toBe('end');
  });
  it('"Not now", and the sound being something else\'s by then, it is left alone', async () => {
    playing = (_, signal) => pause(1000, signal);
    const first = speak();
    await pause(5);
    takeTurn(() => {});
    await speak({ ready: async () => null }, say('Another.'));
    await first;
    expect(log).not.toContain('end');
  });
  it('stopped while it is being asked whether to get ready, it stays stopped', async () => {
    let go = (_: string) => {};
    const all = speak({ ready: () => new Promise((ok) => { go = ok; }) });
    speaker.stop();
    go('m');
    await all;
    await pause(5);
    expect(log).toEqual([]);
  });
});
