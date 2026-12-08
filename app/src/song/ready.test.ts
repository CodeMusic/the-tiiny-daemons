import { describe, expect, it } from 'vitest';
import type { Mind, Model } from '../net/gateway';
import { MUSIC_MODEL, makersAt } from './ready';

const mind = (over: Partial<Mind>): Mind => ({ name: 'x', ok: true, leavesHome: false, think: false, speak: false, music: true, sings: false, ...over });
const loaded: Model[] = [{ id: MUSIC_MODEL, status: 'running' }];
const all = { home: true, world: true, phone: true };
const at = (minds: Mind[], models: Model[] = [], away = all) => makersAt({ status: async () => ({ tiiny: true, kind: 'owner', minds } as never), models: async () => models }, away);

describe('what could make a song', () => {
  it('is the music model, once it is loaded', async () => {
    expect(await at([], loaded)).toEqual({ door: false, other: true });
    expect(await at([], [{ id: MUSIC_MODEL, status: 'downloaded' }])).toEqual({ door: false, other: false });
  });
  it('or something else at home that is there', async () => {
    expect(await at([mind({})])).toEqual({ door: false, other: true });
    expect(await at([mind({ sings: true })])).toEqual({ door: true, other: false });
    expect(await at([mind({ ok: false }), mind({ music: false, think: true })])).toEqual({ door: false, other: false });
  });
  it('but only where the words may go', async () => {
    const out = mind({ leavesHome: true });
    expect(await at([out])).toMatchObject({ other: true });
    expect(await at([out], [], { ...all, world: false })).toMatchObject({ other: false });
    expect(await at([mind({})], [], { home: false, world: false, phone: true })).toMatchObject({ other: false });
  });
  it('is nothing known of, if nobody answers', async () => {
    const no = async () => { throw new Error('x'); };
    expect(await makersAt({ status: no, models: no }, all)).toEqual({ door: false, other: false });
    expect(await makersAt({ status: no, models: async () => loaded }, all)).toEqual({ door: false, other: true });
  });
});
