import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pcmWav } from '../../vendor/companion/src/shared/songmix';
import type { Files } from '../commands/runs';
import { DAEMONS, daemonOf } from '../daemons/catalog';
import { CutOff, within } from '../net/sse';
import type { Sound } from '../voice/speak';
import { takeTurn } from '../voice/turn';
import { backed, melodyWav, ownSong, RATE } from './own';
import { Singer } from './sing';

const cub = daemonOf(1)!;
const frost = daemonOf(343)!;
const sung = pcmWav(Float32Array.from({ length: RATE }, (_, i) => Math.sin(i / 8) / 2), RATE);

let disk: Map<string, Uint8Array>;
let log: string[];
let played: Uint8Array[];
let voice: (id: number) => Promise<Uint8Array | null>;
let playing: (at: (seconds: number) => void, signal: AbortSignal) => Promise<void>;
let singer: Singer;
let made: number;

const files: Files = {
  make: (name) => {
    made++;
    disk.set(name, new Uint8Array());
    return { write: (audio) => { disk.set(name, audio); }, close: () => {} };
  },
  remove: (name) => { disk.delete(name); },
  names: () => [...disk.keys()],
};
const sound: Sound = {
  begin: async () => { log.push('begin'); },
  play: async (file, signal, at) => {
    log.push('play');
    played.push(disk.get(file)!);
    await playing(at!, signal);
    log.push('played');
  },
  say: async () => { throw new Error('never'); },
  end: () => { log.push('end'); },
};
const forever = (signal: AbortSignal) => within(() => new Promise<void>(() => {}), 1e6, signal);
const until = (is: () => boolean) => vi.waitFor(() => { if (!is()) throw new Error('not yet'); }, 5000);
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

beforeEach(() => {
  disk = new Map();
  log = [];
  played = [];
  made = 0;
  voice = async () => null;
  playing = async () => {};
  singer = new Singer({ files, sound, voice: ({ id }) => voice(id) });
  vi.stubGlobal('fetch', () => { throw new Error('there is no connection'); });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('singing', () => {
  it('with no sung file, plays the melody alone, and needs no connection', async () => {
    await singer.sing(cub);
    expect(log).toEqual(['begin', 'play', 'played', 'end']);
    expect(same(played[0], melodyWav(ownSong(cub)!))).toBe(true);
    expect([singer.doing(cub.id), singer.failed(cub.id)]).toEqual([null, false]);
  });

  it('with one, plays the voice over the melody', async () => {
    voice = async (id) => (id === cub.id ? sung : null);
    await singer.sing(cub);
    expect(same(played[0], backed(sung, melodyWav(ownSong(cub)!)))).toBe(true);
  });

  it('with one that can\'t be read, plays the melody alone', async () => {
    const alone = melodyWav(ownSong(cub)!);
    for (const bad of [async () => { throw new Error('no'); }, async () => new Uint8Array(9), () => new Promise<null>(() => {})]) {
      voice = bad;
      singer = new Singer({ files, sound, voice: ({ id }) => voice(id), voiceMs: 50 });
      await singer.sing(cub);
      expect(same(played.at(-1)!, alone)).toBe(true);
    }
  });

  it('says which word is being sung, and tells of no more than changes', async () => {
    const seen: [string | null, number][] = [];
    playing = async (at) => {
      singer.subscribe(() => { seen.push([singer.doing(cub.id), singer.word(cub.id)]); });
      for (const s of [0, 0.1, 0.2, 0.65, 0.7, 1]) at(s); // 96 bpm: a beat, half, half
      expect([singer.word(frost.id), singer.doing(frost.id)]).toEqual([-1, null]);
    };
    const sings = singer.sing(cub);
    expect([singer.doing(cub.id), singer.word(cub.id)]).toEqual(['making', -1]);
    await sings;
    expect(seen).toEqual([['singing', 0], ['singing', 1], ['singing', 2], [null, -1]]);
  });

  it('keeps what it made, but not many', async () => {
    await singer.sing(cub);
    await singer.sing(cub);
    expect(made).toBe(1);
    for (const d of DAEMONS.slice(10, 22)) await singer.sing(d);
    expect(disk.size).toBeLessThanOrEqual(6);
    expect(played.every(Boolean)).toBe(true);
  });

  it('keeps none from when the app was last open: its song may have changed since', async () => {
    disk.set('1.wav', sung);
    disk.set('900.wav', sung);
    singer = new Singer({ files, sound, voice: async () => null });
    await singer.sing(cub);
    expect([same(played[0], melodyWav(ownSong(cub)!)), disk.size]).toEqual([true, 1]);
  });
});

describe('stopping', () => {
  it('stops it as it plays', async () => {
    playing = async (_, signal) => forever(signal);
    const sings = singer.sing(cub);
    await until(() => log.includes('play'));
    singer.stop();
    expect(singer.doing(cub.id)).toBe(null);
    await sings;
    expect(log).toEqual(['begin', 'play', 'end']);
    expect(singer.failed(cub.id)).toBe(false);
  });

  it('stops it as it is made: nothing is played, nor anybody else\'s sound cut', async () => {
    const sings = singer.sing(cub);
    singer.stop();
    await sings;
    expect(log).not.toContain('begin');
    expect(log).not.toContain('play');
    expect(disk.size).toBe(0);
  });

  it('stopped as it is made, having taken the sound from something that was being heard, lets go of it', async () => {
    const sings = singer.sing(cub);
    singer.stop();
    await sings;
    expect(log).toEqual(['end']);
  });

  it('is done by something else taking the sound', async () => {
    playing = async () => { throw new CutOff('stopped'); };
    await singer.sing(cub);
    expect([singer.doing(cub.id), singer.failed(cub.id)]).toEqual([null, false]);
  });

  it('is done by whatever is heard next, and what was heard before is stopped by it', async () => {
    const before = vi.fn();
    takeTurn(before);
    playing = async (_, signal) => forever(signal);
    const sings = singer.sing(cub);
    expect(before).toHaveBeenCalledOnce();
    await until(() => log.includes('play'));
    takeTurn(() => {});
    expect(singer.doing(cub.id)).toBe(null);
    await sings;
    expect(log).not.toContain('end'); // the sound is the other's now
  });

  it('one daemon sings at a time, even pressed as another is being made', async () => {
    playing = async (_, signal) => forever(signal);
    const first = singer.sing(cub);
    const second = singer.sing(frost);
    expect([singer.doing(cub.id), singer.doing(frost.id)]).toEqual([null, 'making']);
    await first;
    await until(() => log.includes('play'));
    expect(log).toEqual(['begin', 'play']);
    expect(same(played[0], melodyWav(ownSong(frost)!))).toBe(true);
    singer.stop();
    await second;
  });
});

it('a voice that did not come in time is waited for again the next time', async () => {
  singer = new Singer({ files, sound, voice: ({ id }) => voice(id), voiceMs: 50 });
  voice = () => new Promise<null>(() => {});
  playing = async () => { expect(disk.size).toBe(1); };
  await singer.sing(cub);
  expect(disk.size).toBe(0);
  voice = async () => sung;
  await singer.sing(cub);
  expect(same(played[1], backed(sung, melodyWav(ownSong(cub)!)))).toBe(true);
  await singer.sing(cub);
  expect(made).toBe(2);
});

describe("what can't be played", () => {
  it('is a song there is none of', async () => {
    const none = { ...cub, id: 9999 };
    await singer.sing(none);
    expect([singer.failed(none.id), singer.doing(none.id), log]).toEqual([true, null, ['end']]);
  });

  it('is said, until the next time, and is made afresh then', async () => {
    playing = async () => { throw new Error('broken'); };
    await singer.sing(cub);
    expect([singer.failed(cub.id), singer.failed(frost.id), disk.size]).toEqual([true, false, 0]);
    playing = async () => {};
    await singer.sing(cub);
    expect([singer.failed(cub.id), disk.size]).toEqual([false, 1]);
  });

  it('is said if this phone has no room to keep it, and can be put away', async () => {
    singer = new Singer({ files: { ...files, make: (name) => ({ ...files.make(name), write: () => { throw new Error('full'); } }) }, sound, voice: async () => null });
    await singer.sing(cub);
    expect([singer.failed(cub.id), log, disk.size]).toEqual([true, ['end'], 0]);
    singer.stop();
    expect(singer.failed(cub.id)).toBe(false);
  });
});

