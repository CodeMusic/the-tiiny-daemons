import { readdirSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Answers } from '../chat/answers';
import type { HomeCommand } from '../net/gateway';
import { Chats } from '../store/chats';
import { memory } from '../store/memory';
import { usable, runCommand, sendTyped, type Choice, type Command, type PhoneCommand, type Typed } from './run';

const typed = (words: string) => words as Typed; // as the box does, for what a person typed
const home = (id: string, words: string, confirm = true): HomeCommand => ({ id, name: id, match: 'any', rules: [{ test: 'starts', words }], confirm });
const phone = (id: `phone:${string}`, words: string): PhoneCommand & { ran: unknown[] } => {
  const ran: unknown[] = [];
  return { ...home(id, words), id, ran, run: (rest, ctx) => { ran.push([rest, ctx.text, ctx.thread]); } };
};

let did: string[];
let choice: Choice;
beforeEach(() => { did = []; choice = 'run'; });
const how = (commands: Command[]) => ({
  commands,
  ask: async (c: Command, said: string) => { did.push(`ask ${c.name}: ${said}`); return choice; },
  chat: (said: string) => { did.push(`chat ${said}`); },
  run: (c: Command, said: string) => { did.push(`run ${c.name}: ${said}`); },
});

describe('what a person typed', () => {
  it('that fits nothing is chatted, and nothing is asked', async () => {
    expect(await sendTyped(typed('hello'), how([home('Movie', 'movie night')]))).toBe(true);
    expect(did).toEqual(['chat hello']);
  });

  it('that fits asks first, then runs', async () => {
    expect(await sendTyped(typed('movie night please'), how([home('Movie', 'movie night')]))).toBe(true);
    expect(did).toEqual(['ask Movie: movie night please', 'run Movie: movie night please']);
  });

  it('that fits, but is only to be chatted, is an ordinary message', async () => {
    choice = 'chat';
    expect(await sendTyped(typed('movie night'), how([home('Movie', 'movie night')]))).toBe(true);
    expect(did).toEqual(['ask Movie: movie night', 'chat movie night']);
  });

  it('that fits, and is thought better of, stays in the box', async () => {
    choice = 'cancel';
    expect(await sendTyped(typed('movie night'), how([home('Movie', 'movie night')]))).toBe(false);
    expect(did).toEqual(['ask Movie: movie night']);
  });

  it('is chatted if it is longer than the home computer takes; the phone takes any', async () => {
    const long = 'sing ' + 'x'.repeat(4000);
    await sendTyped(typed(long), how([home('Sing', 'sing')]));
    await sendTyped(typed(long), how([phone('phone:song', 'sing')]));
    expect(did).toEqual([`chat ${long}`, `ask phone:song: ${long}`, `run phone:song: ${long}`]);
  });

  it('runs at once only if its command says not to ask', async () => {
    await sendTyped(typed('lamp'), how([home('Lamp', 'lamp', false)]));
    expect(did).toEqual(['run Lamp: lamp']);
  });
});

describe('the commands there are', () => {
  const mine = home('mine', 'sing');
  const built = phone('phone:song', 'sing');

  it("are the home computer's before the phone's", () => {
    expect(usable([mine], [], [built])).toEqual([mine, built]);
  });

  it('do not have those off for this phone, wherever they are from', () => {
    expect(usable([mine], ['mine'], [built])).toEqual([built]);
    expect(usable([mine], ['phone:song'], [built])).toEqual([mine]);
  });

  it('with no home computer, are the phone\'s', () => {
    expect(usable(null, [], [built])).toEqual([built]);
  });
});

describe('runCommand', () => {
  const context = () => {
    const asked: unknown[] = [];
    const begun: unknown[][] = [];
    const ctx = {
      thread: 3, daemon: 'Pip',
      gateway: { startCommand: async (...a: unknown[]) => { asked.push(a); return {} as never; } } as never,
      runs: { begin: (thread: number, words: string, name: string, start: () => Promise<unknown>) => { begun.push([thread, words, name]); void start(); } } as never,
    };
    return { asked, begun, ctx };
  };

  it("asks the home computer for its own, with all that was typed and the daemon's name", () => {
    const { asked, begun, ctx } = context();
    runCommand(home('m1', 'movie night'), typed('movie night please'), ctx);
    expect(begun).toEqual([[3, 'movie night please', 'm1']]);
    expect(asked).toEqual([['m1', 'movie night please', 'Pip']]);
  });

  it("does the phone's own with the rest", () => {
    const { asked, ctx } = context();
    const song = phone('phone:song', 'sing');
    runCommand(song, typed('Sing, of rain'), ctx);
    expect(song.ran).toEqual([['of rain', 'Sing, of rain', 3]]);
    expect(asked).toEqual([]);
  });

  it('does nothing with words that do not fit', () => {
    const { begun, ctx } = context();
    runCommand(home('m1', 'movie night'), typed('hello'), ctx);
    expect(begun).toEqual([]);
  });
});

describe('only words a person typed', () => {
  it('an answer with a command\'s words in it starts nothing, nor does asking for it again', async () => {
    const chats = new Chats(memory());
    const answers = new Answers(chats);
    const thread = chats.newThread({ mode: 'regular', title: '', model: '' });
    const says = (text: string, fail = false) => ({ system: '', model: '', ask: async (_: unknown, hear: (d: object) => void) => {
      hear({ text });
      if (fail) throw new Error('cut');
      return { text, by: 'tiiny' };
    } });
    const settle = () => new Promise((ok) => setTimeout(ok, 5));
    const send = (words: string, fail: boolean) => sendTyped(typed(words), { ...how([home('Movie', 'movie night')]), chat: (said) => answers.send(thread, said, says('movie night', fail)) });
    await send('What should I type?', true);
    await settle();
    answers.retry(thread, says('movie night'));
    await settle();
    await send('Really?', false);
    await settle();
    expect(chats.messages(thread).map((m) => [m.role, m.text])).toEqual([['user', 'What should I type?'], ['assistant', 'movie night'], ['user', 'Really?'], ['assistant', 'movie night']]);
    expect(did).toEqual([]);
    expect(chats.runs(thread)).toEqual([]);
  });

  // The type `Typed` is what a command takes, and nothing but the box a person types in makes one.
  const src = new URL('../', import.meta.url);
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f));
  const holding = (what: RegExp) => files.filter((f) => what.test(readFileSync(new URL(f, src), 'utf8'))).sort();

  it('are Typed, which only the box makes', () => {
    expect(holding(/\bas (unknown as )?Typed\b|<Typed>/)).toEqual(['screens/Composer.tsx']);
  });

  it('are sent on only from the box, by the one screen that holds it', () => {
    expect(holding(/\bsendTyped\b/)).toEqual(['commands/run.ts', 'screens/Chat.tsx']);
    expect(holding(/\brunCommand\(/)).toEqual(['commands/run.ts', 'screens/Chat.tsx']);
    expect(holding(/\.startCommand\(/)).toEqual(['commands/run.ts']); // the gateway's, asked by run.ts alone
  });

  it('are out of reach of whatever deals with answers', () => {
    expect(holding(/commands\/runs?'/).filter((f) => /^(chat|minds)\//.test(f))).toEqual([]);
  });
});
