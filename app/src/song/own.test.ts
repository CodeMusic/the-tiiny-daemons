import { describe, expect, it } from 'vitest';
import { HARP } from '../../data/harp';
import { mixWav, pcmWav, songVoicings, wavPcm } from '../../vendor/companion/src/shared/songmix';
import { DAEMONS, daemonOf } from '../daemons/catalog';
import { backed, bitByBit, making, melodyWav, ownSong, RATE, secondsOf, wordAt, wordsOf } from './own';

const cub = ownSong(daemonOf(1)!)!;
const ALL = DAEMONS.map((d) => ({ d, song: ownSong(d)! }));
const LONGEST = ALL.reduce((a, b) => (secondsOf(b.song) > secondsOf(a.song) ? b : a)).song;

const header = (wav: Uint8Array) => {
  const v = new DataView(wav.buffer, wav.byteOffset);
  const said = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4));
  return { riff: said(0), size: v.getUint32(4, true), wave: said(8), kind: v.getUint16(20, true), channels: v.getUint16(22, true), rate: v.getUint32(24, true), bits: v.getUint16(34, true), data: v.getUint32(40, true) };
};
const tone = (hz: number, seconds: number, loud: number, rate = RATE) => pcmWav(Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => loud * Math.sin((2 * Math.PI * hz * i) / rate)), rate);
/** How much of this pitch is in it, as how loud a steady tone of it would be, 0 to 1. */
function pitch(pcm: Int16Array, hz: number, from = 0, seconds = pcm.length / RATE - from): number {
  let re = 0, im = 0;
  const a = Math.round(from * RATE), n = Math.round(seconds * RATE);
  for (let i = 0; i < n; i++) {
    const x = (pcm[a + i] / 32768) * (1 - Math.cos((2 * Math.PI * i) / n));
    re += x * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += x * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return (2 * Math.hypot(re, im)) / n;
}
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const most = (pcm: Int16Array) => pcm.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

describe("a daemon's own song", () => {
  it('is its own verse, and all 399 have one, with words', () => {
    expect(ALL).toHaveLength(399);
    for (const { d, song } of ALL) {
      expect(song.name).toBe(d.name);
      expect(song.sung!.length).toBeGreaterThan(0);
    }
  });
});

describe('a daemon with no song', () => {
  it('has none, and no words', () => {
    expect([ownSong({ id: 9999 }), wordsOf({ id: 9999 })]).toEqual([null, []]);
    expect(wordsOf({ id: 1 }).slice(0, 3)).toEqual(['Mind', 'what', 'you']);
  });
});

describe('melodyWav', () => {
  it("is 16-bit mono, as long as its notes' beats at its bpm", () => {
    for (const song of [cub, LONGEST, ...[343, 59].map((id) => ownSong(daemonOf(id)!)!)]) {
      const wav = melodyWav(song);
      const samples = Math.round(((song.notes.reduce((n, [, beats]) => n + beats, 0) * 60) / song.bpm) * RATE);
      expect(header(wav)).toEqual({ riff: 'RIFF', size: wav.length - 8, wave: 'WAVE', kind: 1, channels: 1, rate: RATE, bits: 16, data: samples * 2 });
      expect(wav.length).toBe(44 + samples * 2);
    }
  });

  it('is the notes, each at its time', () => {
    const pcm = wavPcm(melodyWav(cub));
    let at = 0;
    for (const [midi, beats] of cub.notes) {
      const s = (beats * 60) / cub.bpm;
      const heard = [midi - 1, midi, midi + 1].map((m) => pitch(pcm, hz(m), at, Math.min(s, 0.6)));
      expect(heard[1], `note ${midi} at ${at}`).toBeGreaterThan(1.5 * Math.max(heard[0], heard[2]));
      at += s;
    }
  });

  it("is the companion's own sound", () => {
    const { wav, ...how } = HARP;
    const theirs = wavPcm(mixWav(songVoicings([cub], [1]), [], wavPcm(Uint8Array.from(atob(wav), (c) => c.charCodeAt(0))), how));
    const ours = wavPcm(melodyWav(cub));
    let off = 0;
    for (let i = 0; i < ours.length - RATE / 5; i++) off = Math.max(off, Math.abs(ours[i] - theirs[i]));
    expect(off).toBeLessThan(40); // of 32768
  });

  it('is neither clipped nor nearly silent, and ends without a click', () => {
    const pcm = wavPcm(melodyWav(LONGEST));
    expect(most(pcm)).toBeGreaterThan(8000);
    expect(most(pcm)).toBeLessThan(32767);
    expect(Math.abs(pcm.at(-1)!)).toBeLessThan(50);
  });

  it('can be made a little at a time, to the same end', async () => {
    let turns = 0;
    const tick = setInterval(() => { turns++; }, 0);
    const wav = await bitByBit(making(LONGEST), new AbortController().signal, 1);
    clearInterval(tick);
    expect(turns).toBeGreaterThan(3);
    expect(Buffer.from(wav).equals(Buffer.from(melodyWav(LONGEST)))).toBe(true);
  });

  it('can be stopped as it is made', async () => {
    const stop = new AbortController();
    const made = bitByBit(making(LONGEST), stop.signal, 1);
    stop.abort();
    await expect(made).rejects.toMatchObject({ kind: 'stopped' });
  });
});

describe('wordAt', () => {
  it("follows the words: each from its own note until the next one's, in all 399", () => {
    for (const { song } of ALL) {
      const starts: number[] = [];
      song.notes.reduce((at, [, beats]) => { starts.push(at); return at + (beats * 60) / song.bpm; }, 0);
      song.sung!.forEach(([, note], i) => {
        expect(wordAt(song, starts[note] + 0.001)).toBe(i);
        expect(wordAt(song, starts[note] - 0.001)).toBe(i - 1);
      });
      expect(wordAt(song, secondsOf(song) + 1)).toBe(song.sung!.length - 1); // a voice may ring on
    }
  });

  it('is none before the first, or where there is no time or no word', () => {
    expect([wordAt(cub, -1), wordAt(cub, NaN), wordAt({ ...cub, sung: undefined }, 3)]).toEqual([-1, -1, -1]);
    const late = { ...cub, sung: [['Late', 2]] as [string, number][] };
    expect([wordAt(late, 0.5), wordAt(late, 1)]).toEqual([-1, 0]);
  });
});

describe('backed', () => {
  const voice = tone(880, 2, 0.8);
  const melody = tone(330, 3, 0.7);

  it('is the voice, with the melody quieter behind it, both from the start', () => {
    const pcm = wavPcm(backed(voice, melody));
    for (const from of [0, 0.1, 1]) {
      const [front, behind] = [pitch(pcm, 880, from, 0.1), pitch(pcm, 330, from, 0.1)];
      expect(behind, `at ${from}`).toBeGreaterThan(0.1);
      expect(behind, `at ${from}`).toBeLessThan(front * 0.6);
    }
  });

  it('is as long as the longer', () => {
    expect(wavPcm(backed(voice, melody)).length).toBe(3 * RATE);
    const pcm = wavPcm(backed(melody, voice));
    expect(pcm.length).toBe(3 * RATE);
    expect(pitch(pcm, 330, 2.5, 0.3)).toBeGreaterThan(0.3);
  });

  it('never clips, however loud both are, and is never made louder', () => {
    const loud = pcmWav(new Float32Array(RATE).fill(1), RATE);
    const pcm = wavPcm(backed(loud, loud));
    expect(most(pcm)).toBeLessThan(32767);
    expect(most(pcm)).toBeGreaterThan(30000);
    expect(most(wavPcm(backed(tone(880, 1, 0.1), melody)))).toBeLessThan(0.2 * 32768);
  });

  it('keeps the melody behind a quiet voice, and lets it be heard where there is no voice at all', () => {
    const pcm = wavPcm(backed(tone(880, 2, 0.1), melody));
    expect(pitch(pcm, 330, 0.5, 0.5)).toBeLessThan(pitch(pcm, 880, 0.5, 0.5) * 0.6);
    expect(most(wavPcm(backed(pcmWav(new Float32Array(RATE), RATE), melody)))).toBeGreaterThan(8000);
  });

  it('will not mix what is not such a sound: at another speed, or no sound at all', () => {
    expect(() => backed(tone(880, 1, 0.5, 44100), melody)).toThrow();
    expect(() => backed(new Uint8Array(100), melody)).toThrow();
    expect(() => backed(new Uint8Array(0), melody)).toThrow();
  });
});
