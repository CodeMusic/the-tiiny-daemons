import { beforeEach, describe, expect, it } from 'vitest';
import type { Files } from '../commands/runs';
import { Chats, type Sql } from '../store/chats';
import { memory } from '../store/memory';
import { Clips } from './clips';

let sql: Sql;
let chats: Chats;
let disk: Map<string, number>;
let clips: Clips;
const files: Files = {
  make: (name) => ({ write: (b) => { disk.set(name, (disk.get(name) ?? 0) + b.length); }, close: () => {} }),
  remove: (name) => { disk.delete(name); },
  names: () => [...disk.keys()],
};
const bytes = (n: number) => new Uint8Array(n);
const message = (thread = chats.newThread({ mode: 'daemons', title: '', model: '' })) => chats.addMessage(thread, { role: 'assistant', text: 'x', by: '', state: 'whole' });

beforeEach(() => {
  sql = memory();
  chats = new Chats(sql);
  disk = new Map();
  clips = new Clips(sql, files, 100);
});

describe('what was spoken', () => {
  it('is found again, also when the app is opened again', () => {
    const m = message();
    const file = clips.save(m, 0, 'k', 'wav', bytes(10));
    expect(file).toMatch(/\.wav$/);
    expect(clips.find(m, 0, 'k')).toBe(file);
    const again = new Clips(sql, files, 100);
    again.tidy();
    expect(again.find(m, 0, 'k')).toBe(file);
  });
  it('is not found for another message, piece or key', () => {
    const m = message();
    clips.save(m, 0, 'k', 'wav', bytes(10));
    expect([clips.find(m + 1, 0, 'k'), clips.find(m, 1, 'k'), clips.find(m, 0, 'other')]).toEqual([null, null, null]);
  });
  it('anew takes the place of the old', () => {
    const m = message();
    const old = clips.save(m, 0, 'k', 'wav', bytes(10));
    const now = clips.save(m, 0, 'k2', 'mp3', bytes(10));
    expect([...disk.keys()]).toEqual([now]);
    expect(now).not.toBe(old);
  });
  it('is kept within a bound, the longest unheard going first', () => {
    const [a, b, c] = [message(), message(), message()];
    clips.save(a, 0, 'k', 'wav', bytes(40));
    clips.save(b, 0, 'k', 'wav', bytes(40));
    clips.find(a, 0, 'k'); // heard again
    clips.save(c, 0, 'k', 'wav', bytes(40));
    expect([a, b, c].map((m) => clips.find(m, 0, 'k') !== null)).toEqual([true, false, true]);
    expect([...disk.values()].reduce((x, y) => x + y)).toBe(80);
  });
  it('goes when its conversation does, and no other', () => {
    const thread = chats.newThread({ mode: 'daemons', title: '', model: '' });
    const [gone, stays] = [message(thread), message()];
    clips.save(gone, 0, 'k', 'wav', bytes(10));
    const file = clips.save(stays, 0, 'k', 'wav', bytes(10));
    disk.set('half-written.wav', 3);
    chats.deleteThread(thread);
    clips.tidy();
    expect([...disk.keys()]).toEqual([file]);
    expect([clips.find(gone, 0, 'k'), clips.find(stays, 0, 'k')]).toEqual([null, file]);
  });
  it('is forgotten if its file is gone', () => {
    const m = message();
    clips.save(m, 0, 'k', 'wav', bytes(10));
    disk.clear();
    clips.tidy();
    expect(clips.find(m, 0, 'k')).toBe(null);
  });
  it('can be dropped', () => {
    const m = message();
    clips.save(m, 0, 'k', 'wav', bytes(10));
    clips.drop(m, 0);
    expect([clips.find(m, 0, 'k'), disk.size]).toEqual([null, 0]);
  });
  it('a file to be heard once is no clip', () => {
    const file = clips.once('wav', bytes(10));
    expect(disk.has(file)).toBe(true);
    clips.done(file);
    expect(disk.size).toBe(0);
  });
});
