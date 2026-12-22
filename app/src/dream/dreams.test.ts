import { beforeEach, describe, expect, it } from 'vitest';

import { DREAM_TITLES, type Write } from '../../vendor/companion/src/damagotchi/dreams';
import { daemonOf } from '../daemons/catalog';
import { beginTalk } from '../daemons/talk';
import { mindPush, mindRead } from '../mind/core';
import { Minds } from '../mind/minds';
import { DEFAULT_MIND } from '../mind/types';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import { dayWords, dreamNight, Dreams, lastWake, nightFor, writeWith, type Due } from './dreams';

const HOUR = 3_600_000;
const cfg = DEFAULT_MIND;
const a = daemonOf(343)!;
const b = daemonOf(1)!;
// a morning here, at 7:30, and the 6 a.m. before it
const at = (h: number, m = 0, day = 15) => new Date(2026, 11, day, h, m).getTime();
const morning = at(7, 30);
const wake = at(6);

let sql: Sql;
let clock: number;
let chats: Chats;
let minds: Minds;
let dreams: Dreams;

const said = (d = a, when = at(22, 0, 14)) => {
  const was = clock;
  clock = when;
  chats.begin(beginTalk(chats, d, ''), 'hello');
  clock = was;
};

beforeEach(() => {
  sql = memory();
  clock = morning;
  chats = new Chats(sql, () => clock);
  minds = new Minds(sql, () => clock);
  dreams = new Dreams(sql);
});

// what a model would write: two tellings, then the made-whole one as JSON
const asked: string[] = [];
const model = (tone = 'BRIGHT') => async (_system: string, user: string) => {
  asked.push(user);
  if (user.startsWith('You told last night')) return `{"title": "a door of light", "centre": "HEART", "tone": "${tone}", "dream": "I dreamt the door was open."}`;
  return 'I dreamt of a long road.';
};

describe('a night on the Tiiny', () => {
  it('ends at the last 6 a.m.', () => {
    expect(lastWake(morning)).toBe(wake);
    expect(lastWake(at(5, 59))).toBe(at(6, 0, 14));
  });

  it('begins at the last talk, but no earlier than 8 p.m., and is ten hours at most', () => {
    expect(nightFor(at(23, 0, 14), wake, morning)).toMatchObject({ hours: 8.5, stirs: 0, tucked: false });
    expect(nightFor(at(13, 0, 14), wake, morning)).toMatchObject({ from: new Date(at(20, 0, 14)).toISOString(), hours: 10 });
    expect(nightFor(at(5, 50), wake, at(6, 10))).toBeNull(); // no night to speak of
  });

  it('says only how much was said the day before, never what', () => {
    expect([dayWords(1), dayWords(3), dayWords(9)]).toEqual(['a few words together', 'some talk together', 'a long talk together']);
  });
});

describe('who dreams', () => {
  it('is each daemon talked with in the day before the morning, once', () => {
    said(a);
    said(a, at(23, 0, 14));
    said(b, at(9, 0, 14));
    said(b, at(5, 0, 13)); // the day before that: not this night's
    const due = dreams.due(wake).sort((x, y) => x.daemon - y.daemon);
    expect(due).toEqual([{ daemon: b.id, talks: 1, last: at(9, 0, 14) }, { daemon: a.id, talks: 2, last: at(23, 0, 14) }].sort((x, y) => x.daemon - y.daemon));
  });

  it('is never a daemon talked with in regular mode', () => {
    clock = at(22, 0, 14);
    chats.begin(chats.newThread({ mode: 'regular', title: 'x', model: '' }), 'hi');
    clock = morning;
    expect(dreams.due(wake)).toEqual([]);
  });
});

describe('a dream', () => {
  const due = (): Due => ({ daemon: a.id, talks: 3, last: at(22, 0, 14) });
  const night = (write: Write | null) =>
    dreamNight({ daemon: a, due: due(), wake, now: morning, minds, dreams, cfg, person: 'Sam', write });

  it('is told twice and made whole with the same ask as the companion, and kept with its signature', async () => {
    said(a);
    asked.length = 0;
    const kept = await night(model());
    expect(kept?.dream).toMatchObject({ text: 'I dreamt the door was open.', title: 'A DOOR OF LIGHT', tone: 'bright', quality: 'vivid', by: 'module', device: 'tiiny' });
    expect(kept?.signature).toMatchObject({ title: 'A DOOR OF LIGHT', tone: 'bright', quality: 'vivid', centre: 3 });
    expect(asked[0]).toContain('Yesterday, with Sam: some talk together.');
    expect(dreams.last(a.id)).toEqual(kept);
    expect(dreams.due(wake)).toEqual([]); // dreamt once
  });

  it('wakes it a little glad from a bright vivid night, and eases the thought it is stuck on', async () => {
    minds.setNature(a, cfg, { N: 4 }); // a worrier, whatever its species: its thought lasts two rounds
    for (let i = 0; i < 3; i++) minds.change(a, cfg, (m, t) => mindPush(m, { kind: 'test', at: t, shifts: { sad: 3 }, why: 'left alone' }, t, cfg));
    const before = minds.load(a, cfg);
    expect(before.thought?.rounds).toBeGreaterThan(1);
    await night(model());
    const after = minds.load(a, cfg);
    expect(mindRead(after, clock, cfg).mood.glad).toBeGreaterThan(mindRead(before, clock, cfg).mood.glad);
    expect(after.thought?.rounds).toBe(before.thought!.rounds - 1);
  });

  it('is written from its night when no model answers', async () => {
    const kept = await night(null);
    expect(kept?.dream.by).toBe('words');
    expect(kept?.dream.text).toMatch(/^I dreamt/);
    expect(DREAM_TITLES).toContain(kept?.signature.title);
  });

  it('is written too when a model answers nothing', async () => {
    const kept = await night(async () => null);
    expect(kept?.dream.by).toBe('words');
  });

  it('is not dreamt twice at once', async () => {
    const [one, two] = await Promise.all([night(model()), night(model())]);
    expect([one, two].filter(Boolean)).toHaveLength(1);
  });

  it('is forgotten with its daemon', async () => {
    await night(null);
    dreams.forget(a.id);
    expect(dreams.last(a.id)).toBeNull();
  });
});

describe('the ask', () => {
  it('is one answer, from the model chosen, with room for its words', async () => {
    let q: any;
    const write = writeWith(async (question, onDelta) => { q = question; onDelta({ text: 'I dreamt.' }); return { text: 'I dreamt.', by: 'tiiny' }; }, { model: 'm', thinking: false });
    expect(await write('who', 'tell it', 400)).toBe('I dreamt.');
    expect(q).toMatchObject({ system: 'who', shortSystem: 'who', messages: [{ role: 'user', content: 'tell it' }], model: 'm', thinking: false, maxTokens: 720 });
  });
});
