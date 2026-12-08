import { beforeEach, describe, expect, it } from 'vitest';
import { Chats, NewerDatabase, VERSION, type Sql } from './chats';
import { memory } from './memory';

let sql: Sql;
let chats: Chats;
beforeEach(() => {
  sql = memory();
  chats = new Chats(sql, () => 1000);
});
const begun = (words: string, mode: 'regular' | 'daemons' = 'regular', daemon = '') => {
  const id = chats.newThread({ mode, daemon, title: words, model: '' });
  chats.begin(id, words);
  return id;
};

describe('threads', () => {
  it('are the newest spoken in first, whatever the clock says', () => {
    const a = begun('a');
    const b = begun('b');
    expect(chats.threads('regular').map((t) => t.id)).toEqual([b, a]);
    new Chats(sql, () => 1).begin(a, 'again');
    expect(chats.threads('regular').map((t) => t.id)).toEqual([a, b]);
  });

  it('are kept apart by mode and daemon', () => {
    const r = begun('r');
    const f = begun('f', 'daemons', 'FIRST');
    const s = begun('s', 'daemons', 'SECOND');
    expect(chats.threads('regular').map((t) => t.id)).toEqual([r]);
    expect(chats.threads('daemons').map((t) => t.id)).toEqual([s, f]);
    expect(chats.threads('daemons', 'FIRST').map((t) => t.id)).toEqual([f]);
    expect(chats.thread(f)).toMatchObject({ mode: 'daemons', daemon: 'FIRST', title: 'f' });
    expect(chats.thread(99)).toBeNull();
  });

  it('with nothing said in it is not listed', () => {
    chats.newThread({ mode: 'regular', title: '', model: '' });
    expect(chats.threads('regular')).toEqual([]);
  });

  it('keeps its model', () => {
    const a = begun('a');
    chats.setModel(a, 'Pretend/Model-2');
    expect(chats.thread(a)?.model).toBe('Pretend/Model-2');
  });

  it('deleted, takes its messages and no others, and a late save brings nothing back', () => {
    const a = begun('a');
    const b = begun('b');
    const late = chats.messages(a)[1].id;
    chats.deleteThread(a);
    chats.saveMessage(late, { text: 'late' });
    expect(chats.threads('regular').map((t) => t.id)).toEqual([b]);
    expect(chats.messages(a)).toEqual([]);
    expect(chats.messages(b)).toHaveLength(2);
    expect(sql.all('SELECT * FROM messages')).toHaveLength(2);
  });
});

describe('messages', () => {
  it('come back in order, just as they went in', () => {
    const a = chats.newThread({ mode: 'regular', title: '', model: '' });
    chats.addMessage(a, { role: 'user', text: "it's \u{1F98A}\n\"x\"; DROP TABLE messages", by: '', state: 'whole' });
    const id = chats.addMessage(a, { role: 'assistant', text: 'Hel', by: 'tiiny', state: 'partial' });
    chats.saveMessage(id, { text: 'Hello', thinking: 'Hm', state: 'whole' });
    expect(chats.messages(a)).toMatchObject([
      { role: 'user', text: "it's \u{1F98A}\n\"x\"; DROP TABLE messages", state: 'whole', at: 1000 },
      { id, role: 'assistant', text: 'Hello', thinking: 'Hm', by: 'tiiny', state: 'whole' },
    ]);
  });

  it('begin keeps what was said with an answer to come, so a phone that dies at once has both', () => {
    const a = begun('Hello?');
    expect(chats.messages(a)).toMatchObject([
      { role: 'user', text: 'Hello?', state: 'whole' },
      { role: 'assistant', text: '', by: '', state: 'partial' },
    ]);
  });

  it('are still there when the app is opened again', () => {
    const a = begun('a');
    expect(new Chats(sql).messages(a)).toHaveLength(2);
  });
});

describe('a database an earlier build made', () => {
  it('gains the commands, and loses nothing', () => {
    const a = begun('a');
    sql.exec('DROP TABLE runs; PRAGMA user_version = 1');
    chats = new Chats(sql);
    chats.saveRun(chats.beginRun(a, 'movie night', 'Movie'), { state: 'done', text: 'Dim.' });
    expect(chats.messages(a).map((m) => [m.role, m.text])).toEqual([['user', 'a'], ['assistant', ''], ['asked', 'movie night'], ['ran', 'Dim.']]);
    expect(chats.runs(a)).toMatchObject([{ name: 'Movie', state: 'done', job: '' }]);
  });
});

describe('the version of the database', () => {
  const version = () => sql.all<{ user_version: number }>('PRAGMA user_version')[0].user_version;

  it('is this one, in a new install and in one opened again', () => {
    expect(version()).toBe(VERSION);
    new Chats(sql);
    expect(version()).toBe(VERSION);
  });

  it('a newer build\'s is left exactly as it is', () => {
    begun('a');
    sql.exec(`DROP TABLE runs; ALTER TABLE songs DROP COLUMN request; PRAGMA user_version = ${VERSION + 1}`);
    const all = () => JSON.stringify([version(), sql.all('SELECT name, sql FROM sqlite_master'), sql.all('SELECT * FROM messages')]);
    const before = all();
    expect(() => new Chats(sql)).toThrow(NewerDatabase);
    expect(all()).toBe(before);
  });

  it('every older one is brought up to this one, whole or not at all', () => {
    for (let v = 0; v < VERSION; v++) {
      sql = memory();
      new Chats(sql);
      sql.exec(`DROP TABLE songs; PRAGMA user_version = ${v}`);
      new Chats(sql);
      expect(version()).toBe(VERSION);
      expect(sql.all('SELECT request FROM songs')).toEqual([]);
    }
    sql = memory();
    const failing: Sql = { ...sql, exec: (q) => { if (q.includes('user_version =')) throw new Error('full'); sql.exec(q); } };
    expect(() => new Chats(failing)).toThrow('full');
    expect([version(), sql.all('SELECT name FROM sqlite_master')]).toEqual([0, []]);
  });

  it('with the last column of songs missing, gains it', () => {
    sql.exec('ALTER TABLE songs DROP COLUMN request');
    new Chats(sql);
    expect(sql.all('SELECT request FROM songs')).toEqual([]);
  });
});
