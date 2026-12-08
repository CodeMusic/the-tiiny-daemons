// A daemon's own song, from the game: its verse's melody on the companion's harp, and the sung voice over it. All of it is worked out on
// this phone, a little at a time, so that the app never stops for it (bitByBit).
import { HARP } from '../../data/harp';
import { SONGS, type SongPart } from '../../vendor/companion/src/damagotchi/ownsong';
import { mixWav, partMs, pcmWav, songVoicings, wavPcm } from '../../vendor/companion/src/shared/songmix';
import type { Daemon } from '../daemons/catalog';
import { CutOff } from '../net/sse';

/** Samples a second, in all of this: the companion's. */
export const RATE = 22050;

const LOUDEST = 0.7; // a melody's loudest moment, as the companion has it; 1 is as loud as there is
const FADE = Math.round(RATE * 0.03); // samples: the last bass note is still ringing as the song ends
const BEHIND = 0.4; // how loud the melody is, to the voice's 1
const CEILING = 0.98;
const SOUNDING = 300; // of 32768: quieter is silence, and says nothing of how loud a thing is
const BIT = 16384; // samples done at once

/** Its own verse. An evolved daemon's line has earlier ones, which are its earlier forms' own. */
export const ownSong = ({ id }: Pick<Daemon, 'id'>): SongPart | null => SONGS.parts[String(id)] ?? null;

/** The words of it. */
export const wordsOf = (daemon: Pick<Daemon, 'id'>): string[] => (ownSong(daemon)?.sung ?? []).map(([word]) => word);

export const secondsOf = (song: SongPart): number => partMs(song) / 1000;

/** Which of its words is being sung this far in, as a place in `sung`. -1: none yet. */
export function wordAt(song: SongPart, seconds: number): number {
  const words = song.sung ?? [];
  let word = -1;
  let start = 0;
  for (let note = 0; note < song.notes.length && start <= seconds; note++) {
    if (words[word + 1]?.[1] === note) word++;
    start += (song.notes[note][1] * 60) / song.bpm;
  }
  return word;
}

/** Its melody, whole: a WAV, 16-bit mono. */
export const melodyWav = (song: SongPart): Uint8Array => whole(making(song));

/** A sung voice, with the melody quieter behind it, both from the start. All three are WAVs like melodyWav's; throws if given another kind. */
export const backed = (voice: Uint8Array, melody: Uint8Array): Uint8Array => whole(backing(voice, melody));

/** melodyWav, a little at a time. */
export function* making(song: SongPart): Generator<void, Uint8Array> {
  const { pcm, how } = harp();
  const mix = new Float32Array(Math.round(secondsOf(song) * RATE));
  for (const note of songVoicings([song], [1])) {
    // Each by itself, and at half its loudness, which the companion's mixer then leaves as it is.
    const one = wavPcm(mixWav([{ ...note, at: 0, vel: note.vel / 2 }], [], pcm, how));
    const from = Math.round((note.at / 1000) * RATE);
    const length = Math.min(one.length, mix.length - from);
    for (let i = 0; i < length; i++) mix[from + i] += one[i] / 16384;
    yield;
  }
  for (let i = 1; i <= Math.min(FADE, mix.length); i++) mix[mix.length - i] *= (i - 1) / FADE;
  const peak = yield* peakOf(mix);
  return yield* wavOf(mix, peak > 0 ? LOUDEST / Math.max(peak, LOUDEST) : 0);
}

/** backed, a little at a time. */
export function* backing(voice: Uint8Array, melody: Uint8Array): Generator<void, Uint8Array> {
  const front = pcmOf(voice);
  const behind = pcmOf(melody);
  const [voiced, played] = [yield* loudness(front), yield* loudness(behind)];
  const quiet = voiced && played ? Math.min(1, (BEHIND * voiced) / played) : 1;
  const mix = new Float32Array(Math.max(front.length, behind.length));
  for (let i = 0; i < mix.length; i++) {
    mix[i] = ((i < front.length ? front[i] : 0) + (i < behind.length ? behind[i] * quiet : 0)) / 32768;
    if (i % BIT === 0) yield;
  }
  const peak = yield* peakOf(mix);
  return yield* wavOf(mix, Math.min(1, CEILING / peak));
}

/** It over and over, and then silence until it is this many seconds long. */
export function looped(wav: Uint8Array, times: number, seconds = 0): Uint8Array {
  const one = wav.subarray(44);
  const length = Math.max(one.length * times, seconds * RATE * 2);
  const out = new Uint8Array(44 + length);
  out.set(pcmWav([], RATE));
  for (let i = 0; i < times; i++) out.set(one, 44 + i * one.length);
  const told = new DataView(out.buffer);
  told.setUint32(4, out.length - 8, true);
  told.setUint32(40, length, true);
  return out;
}

/** It at half the rate, and so half the size. */
export function halved(wav: Uint8Array): Uint8Array {
  const pcm = pcmOf(wav);
  const half = new Int16Array(pcm.length >> 1);
  for (let i = 0; i < half.length; i++) half[i] = (pcm[2 * i] + pcm[2 * i + 1]) >> 1;
  return pcmWav(half, RATE / 2);
}

/** For how many seconds there is anything to hear in it. A WAV like melodyWav's; throws if given another kind. */
export function* sounding(wav: Uint8Array): Generator<void, number> {
  const pcm = pcmOf(wav);
  let count = 0;
  for (let i = 0; i < pcm.length; i += RATE / 10) { // by tenths, since every wave passes through silence
    const to = Math.min(i + RATE / 10, pcm.length);
    let peak = 0;
    for (let n = i; n < to; n++) peak = Math.max(peak, Math.abs(pcm[n]));
    if (peak > SOUNDING) count += to - i;
    yield;
  }
  return count / RATE;
}

/** Does it in the gaps between whatever else the app has to do, `ms` at a time or as near as its steps let it. */
export async function bitByBit<T>(work: Generator<void, T>, signal: AbortSignal, ms = 8): Promise<T> {
  while (true) {
    await new Promise((next) => setTimeout(next, 0));
    if (signal.aborted) throw new CutOff('stopped');
    const until = Date.now() + ms;
    do {
      const step = work.next();
      if (step.done) return step.value;
    } while (Date.now() < until);
  }
}

function whole<T>(work: Generator<void, T>): T {
  while (true) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

let kept: { pcm: Int16Array, how: Omit<typeof HARP, 'wav'> } | null = null;

function harp() {
  const { wav, ...how } = HARP;
  return kept ??= { pcm: wavPcm(Uint8Array.from(atob(wav), (c) => c.charCodeAt(0))), how };
}

function pcmOf(wav: Uint8Array): Int16Array {
  const told = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  if (wav.length < 44 || told.getUint16(20, true) !== 1 || told.getUint16(22, true) !== 1 || told.getUint32(24, true) !== RATE || told.getUint16(34, true) !== 16) {
    throw new Error('not a sound of this kind');
  }
  return wavPcm(wav);
}

function* peakOf(mix: Float32Array): Generator<void, number> {
  let peak = 0;
  for (let i = 0; i < mix.length; i++) {
    const x = mix[i] < 0 ? -mix[i] : mix[i];
    if (x > peak) peak = x;
    if (i % BIT === 0) yield;
  }
  return peak;
}

/** How loud it is while it sounds. */
function* loudness(pcm: Int16Array): Generator<void, number> {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < pcm.length; i++) {
    if (pcm[i] > SOUNDING || pcm[i] < -SOUNDING) {
      sum += pcm[i] * pcm[i];
      count++;
    }
    if (i % BIT === 0) yield;
  }
  return count ? Math.sqrt(sum / count) : 0;
}

function* wavOf(mix: Float32Array, times: number): Generator<void, Uint8Array> {
  const wav = new Uint8Array(44 + mix.length * 2);
  wav.set(pcmWav([], RATE));
  const told = new DataView(wav.buffer);
  told.setUint32(4, wav.length - 8, true);
  told.setUint32(40, mix.length * 2, true);
  const pcm = new Int16Array(wav.buffer, 44); // a WAV's samples are low byte first, as every iPhone's are
  for (let i = 0; i < mix.length; i++) {
    pcm[i] = Math.round(mix[i] * times * 32767);
    if (i % BIT === 0) yield;
  }
  return wav;
}
