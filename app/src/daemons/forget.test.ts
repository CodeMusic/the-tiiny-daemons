import { beforeEach, expect, it } from 'vitest';
import { Answers } from '../chat/answers';
import { Runs, type Files } from '../commands/runs';
import { mindRead } from '../mind/core';
import { Minds } from '../mind/minds';
import { defaultSettings } from '../store/settings';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import { Clips } from '../voice/clips';
import { Voices } from '../voice/recipe';
import { daemonOf } from './catalog';
import { forgetTalk } from './forget';
import { beginTalk, talkWith } from './talk';

const first = daemonOf(1)!;
const second = daemonOf(2)!;
let sql: Sql;
let chats: Chats;
let sent: Set<string>;
let spoken: Set<string>;
let quiet: number;

const filesIn = (disk: Set<string>): Files => ({
  make: (name) => ({ write: () => { disk.add(name); }, close: () => {} }),
  remove: (name) => { disk.delete(name); },
  names: () => [...disk],
});
let deps: Parameters<typeof forgetTalk>[1];

beforeEach(() => {
  sql = memory();
  chats = new Chats(sql);
  sent = new Set();
  spoken = new Set();
  quiet = 0;
  deps = { chats, answers: new Answers(chats), runs: new Runs(chats, filesIn(sent)), clips: new Clips(sql, filesIn(spoken)), hush: () => { quiet++; } };
});

/** A talk with everything in it: something said, spoken aloud, and a song. */
function talk(daemon = first): number {
  const id = beginTalk(chats, daemon, '');
  const answer = chats.begin(id, 'Hello');
  chats.saveMessage(answer, { text: 'Hello.', state: 'whole' });
  deps.clips.save(answer, 0, 'k', 'wav', new Uint8Array(4));
  const song = chats.beginRun(id, 'sing', 'Make a song', { daemon: daemon.id, title: 'Rain', style: '', lyrics: 'la', times: 1 });
  chats.saveRun(song, { state: 'done', mime: 'audio/wav', file: `${song}.wav` });
  chats.saveRetelling({ message: song, text: 'I sang', by: 'tiiny' });
  sent.add(`${song}.wav`);
  return id;
}

it('takes everything that was said, and every sound and song with it', () => {
  talk();
  forgetTalk(first, deps);
  expect([talkWith(chats, first), sent.size, spoken.size, quiet]).toEqual([null, 0, 0, 1]);
  for (const table of ['threads', 'messages', 'runs', 'songs', 'retellings', 'clips']) expect(sql.all(`SELECT * FROM ${table}`), table).toEqual([]);
});

it("leaves another daemon's, and regular ones", () => {
  talk();
  const other = talk(second);
  const regular = chats.newThread({ mode: 'regular', title: 'r', model: '' });
  chats.begin(regular, 'Hi');
  forgetTalk(first, deps);
  expect(talkWith(chats, second)?.id).toBe(other);
  expect(chats.threads('regular').map((t) => t.id)).toEqual([regular]);
  expect([sent.size, spoken.size]).toEqual([1, 1]);
});

it('leaves what it is like, how it feels, and how it sounds', () => {
  const minds = new Minds(sql);
  const voices = new Voices(sql);
  const cfg = defaultSettings().mind;
  minds.set(first, cfg, { m: { glad: 9 }, p: { O: -7 } });
  voices.save(first, 'A voice like gravel.');
  talk();
  const before = minds.load(first, cfg);
  forgetTalk(first, deps);
  const after = new Minds(sql).load(first, cfg);
  expect(mindRead(after, before.seen, cfg).nature).toEqual(mindRead(before, before.seen, cfg).nature);
  expect(mindRead(after, after.seen, cfg).mood).toEqual(mindRead(before, after.seen, cfg).mood); // read at one moment: the core never reads behind what it has seen
  expect(new Voices(sql).recipe(first)).toBe('A voice like gravel.');
});

it('an answer still coming is stopped, and is not put back', async () => {
  const id = beginTalk(chats, first, '');
  let say = (_: string) => {};
  deps.answers.send(id, 'Hello', { ask: (_, heard) => new Promise((ok) => { say = (text) => { heard({ text }); ok({ text, by: 'tiiny' }); }; }), system: '', model: '' });
  forgetTalk(first, deps);
  say('Too late.');
  await new Promise((ok) => setTimeout(ok, 20));
  expect([deps.answers.live(id), sql.all('SELECT * FROM messages')]).toEqual([null, []]);
});

it('whoever shows it is told', () => {
  talk();
  const before = deps.runs.rounds();
  forgetTalk(first, deps);
  expect(deps.runs.rounds()).toBeGreaterThan(before);
});

it('with nothing said yet, does nothing', () => {
  forgetTalk(second, deps);
  expect(sql.all('SELECT * FROM threads')).toEqual([]);
});
