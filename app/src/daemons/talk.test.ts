import { beforeEach, describe, expect, it } from 'vitest';
import { Answers } from '../chat/answers';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import { daemonOf } from './catalog';
import { beginTalk, gateOf, talkWith } from './talk';

const first = daemonOf(1)!;
const second = daemonOf(2)!;
let sql: Sql;
let chats: Chats;
beforeEach(() => {
  sql = memory();
  chats = new Chats(sql);
});

describe('a conversation with a daemon', () => {
  it('is not there until something is said', () => {
    expect(talkWith(chats, first)).toBeNull();
  });

  it('is one, however often it is gone back to, and there when the app is opened again', () => {
    const id = beginTalk(chats, first, 'Model-1');
    chats.begin(id, 'Hello');
    const again = new Chats(sql);
    expect(beginTalk(again, first, 'Model-2')).toBe(id);
    expect(talkWith(again, first)).toMatchObject({ id, mode: 'daemons', model: 'Model-1', title: first.name });
  });

  it("is that daemon's alone, and apart from the regular ones", () => {
    const regular = chats.newThread({ mode: 'regular', title: '', model: '' });
    chats.begin(regular, 'Hi');
    const a = beginTalk(chats, first, '');
    chats.begin(a, 'Hello, first');
    expect(talkWith(chats, second)).toBeNull();
    const b = beginTalk(chats, second, '');
    chats.begin(b, 'Hello, second');
    expect(talkWith(chats, first)?.id).toBe(a);
    expect(talkWith(chats, second)?.id).toBe(b);
    expect(chats.threads('regular').map((t) => t.id)).toEqual([regular]);
  });

  it('gets its own answers, though another daemon is being talked with when they come', async () => {
    const answers = new Answers(chats);
    const tell: Record<string, (text: string) => void> = {};
    const asks = (name: string) => ({ system: name, model: '', ask: () => new Promise<{ text: string, by: string }>((ok) => { tell[name] = (text) => ok({ text, by: 'tiiny' }); }) });
    const a = beginTalk(chats, first, '');
    answers.send(a, 'Hello, first', asks('first'));
    const b = beginTalk(chats, second, '');
    answers.send(b, 'Hello, second', asks('second'));
    tell.first('I am first.');
    tell.second('I am second.');
    await new Promise((ok) => setTimeout(ok, 5));
    expect(chats.messages(a).map((m) => m.text)).toEqual(['Hello, first', 'I am first.']);
    expect(chats.messages(b).map((m) => m.text)).toEqual(['Hello, second', 'I am second.']);
  });

  it('has one gate, so that words on their way are not passed by more on coming back', () => {
    gateOf(first).busy = true;
    expect(gateOf(first).busy).toBe(true);
    expect(gateOf(second).busy).toBe(false);
    gateOf(first).busy = false;
  });
});
