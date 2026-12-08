import { describe, expect, it } from 'vitest';
import { Chats, VERSION } from './chats';
import { memory } from './memory';
import { opened, TROUBLE } from './open';

describe('opening what is kept', () => {
  it('gives it', () => {
    const got = opened(() => new Chats(memory()));
    expect('store' in got && got.store.threads('regular')).toEqual([]);
  });

  it('a newer build\'s is told apart from one that can\'t be opened', () => {
    const sql = memory();
    sql.exec(`PRAGMA user_version = ${VERSION + 1}`);
    expect(opened(() => new Chats(sql))).toEqual({ trouble: 'newer' });
    expect(opened(() => { throw new Error('file is not a database'); })).toEqual({ trouble: 'unopened' });
  });

  it('says what to do, and that nothing was deleted', () => {
    expect(TROUBLE.newer.what).toMatch(/update/i);
    for (const { what } of Object.values(TROUBLE)) expect(what).toMatch(/nothing has been deleted/i);
  });
});
