import { describe, expect, it } from 'vitest';
import { pcmWav } from '../../vendor/companion/src/shared/songmix';
import { daemonOf } from '../daemons/catalog';
import { finished, NoSong } from './finish';
import { backed, looped, melodyWav, ownSong, RATE, secondsOf, sounding } from './own';

const cub = daemonOf(1)!;
const part = ownSong(cub)!;
const song = (made: 'voice' | 'song', times = 2) => ({ message: 1, daemon: 1, title: '', style: '', lyrics: 'la', times, made, bytes: 0, request: '' });
const tone = (seconds: number, loud = 0.3) => pcmWav(Array.from({ length: Math.round(seconds * RATE) }, (_, i) => loud * Math.sin(i / 10)), RATE);
const whole = <T>(g: Generator<void, T>): T => { for (;;) { const s = g.next(); if (s.done) return s.value; } };

describe('a song that has come', () => {
  it('whole is left as it is', async () => expect(await finished(song('song'), async () => tone(20))).toBe(null));

  it("as the voice alone has the daemon's melody put behind it, as often as it was sung", async () => {
    const voice = tone(5);
    const got = await finished(song('voice', 2), async () => voice);
    expect(Buffer.from(got!).equals(Buffer.from(backed(voice, looped(melodyWav(part), 2))))).toBe(true);
    expect((got!.length - 44) / 2 / RATE).toBeCloseTo(2 * secondsOf(part), 1);
  });

  it.each(['voice', 'song'] as const)('with nothing to hear in it is no song (%s)', async (made) => {
    for (const wav of [tone(20, 0), tone(20, 0.003), tone(0.2)]) await expect(finished(song(made), async () => wav)).rejects.toMatchObject({ how: 'silent' });
  });

  it('that is no sound is no song', async () => {
    await expect(finished(song('song'), async () => { throw new Error('not a sound'); })).rejects.toBeInstanceOf(NoSong);
    await expect(finished(song('voice'), async () => new Uint8Array(3))).rejects.toMatchObject({ how: 'unreadable' });
  });

  it('where nothing can be read is trusted, if it is whole; a voice with no melody is no song', async () => {
    expect(await finished(song('song'), null)).toBe(null);
    await expect(finished(song('voice'), null)).rejects.toMatchObject({ how: 'unreadable' });
  });
});

it('sounding is how long there is anything to hear', () => {
  expect(whole(sounding(tone(2)))).toBeCloseTo(2);
  expect(whole(sounding(looped(tone(1), 1, 4)))).toBeCloseTo(1);
});
