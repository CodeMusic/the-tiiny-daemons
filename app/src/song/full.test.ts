import { describe, expect, it } from 'vitest';
import { DAEMONS, daemonOf } from '../daemons/catalog';
import { AXES } from '../mind/curve';
import type { Axis, Mind } from '../mind/types';
import type { AskMind, Question } from '../minds/ask';
import { Gateway, type Job, type SongRequest } from '../net/gateway';
import { defaultSettings } from '../store/settings';
import { asked, check, lyricsIn, make, NoWords, plan, shape, songOf, verseOf } from './full';
import { ownSong, secondsOf } from './own';

const cub = daemonOf(1)!;
const part = ownSong(cub)!;
const four = 'Rain on the window\nRain on the stair\nSoft little footsteps\nGoing nowhere';
const cfg = defaultSettings().mind;
const all = <T>(of: T) => Object.fromEntries(AXES.map((a) => [a, of])) as Record<Axis, T>;
const none = { O: 0, C: 0, E: 0, A: 0, N: 0 };
const blank = ({ p = none, sad = 0 } = {}): Mind => ({
  base: { p: none, m: all(0) }, p, m: { ...all({ v: 0, at: 0 }), sad: { v: sad, at: Date.now() } }, thought: null, extreme: [], drifted: {}, seen: Date.now(),
});
const around = (say: string | ((q: Question) => string)) => {
  const questions: Question[] = [];
  const ask: AskMind = async (q, hear) => {
    questions.push(q);
    const text = typeof say === 'string' ? say : say(q);
    hear({ text });
    return { text, by: 'tiiny' };
  };
  return { questions, how: { ask, cfg, model: 'big', thinking: false, short: false } };
};
const JOB: Job = { id: 'j', kind: 'song', state: 'queued', progress: 0, by: '', text: '', mime: '', error: null };

describe('asking for a song', () => {
  it.each(['Sing', 'sing me a song about the rain', 'please make a song for my cat', 'Could you write a song?', 'Will you sing me something'])('%s: is', (words) => expect(asked(words)).toBe(true));
  it.each(['that song was sad', 'I like singing', 'make me a sandwich', 'what song is it'])('%s: is not', (words) => expect(asked(words)).toBe(false));
});

describe('lyricsIn', () => {
  it('is whatever comes after "lyrics:", as it was', () => {
    expect(lyricsIn('a slow one. Lyrics:\n  One  line,\n\tand “two”!')).toBe('One  line,\n\tand “two”!');
    expect(lyricsIn('lyrics: just the one')).toBe('just the one');
    expect(lyricsIn('lyrics:  ')).toBe(null);
  });
  it('or three lines or more, as they were', () => {
    const words = 'First  one…\n\nsecond one\n  THIRD one ';
    expect(lyricsIn(words)).toBe(words);
    expect(lyricsIn(`with these words:\n${four}`)).toBe(four);
  });
  it('and two lines are only a request', () => {
    expect(lyricsIn('about the rain\n\nand the sea')).toBe(null);
    expect(lyricsIn('like this:\none\ntwo')).toBe(null);
    expect(lyricsIn('')).toBe(null);
  });
});

describe('plan', () => {
  it('gives back lyrics that were given unchanged, and asks nobody', async () => {
    const { questions, how } = around('no');
    const words = 'My  DAEMONS — “ünder” _the_ hill\n\n[chorus]\nla (la)\nla';
    const got = await plan(cub, blank(), `sing ${words}`, words, how);
    expect(got!.lyrics).toBe(words);
    expect(got!.title).toBe('My DAEMONS — “ünder” _the_ hill');
    expect(got!.style).toBeTruthy();
    expect(questions).toEqual([]);
  });

  it('with none, asks the large model as the daemon is, not thinking, and only so long', async () => {
    const { questions, how } = around(JSON.stringify({ title: 'Rain', style: 'slow folk', lyrics: four }));
    const mind = blank({ p: { O: 8, C: 0, E: 0, A: 0, N: 0 }, sad: 9 });
    expect(await plan(cub, mind, 'sing me a song about the rain', 'me a song about the rain', how)).toEqual({ title: 'Rain', style: 'slow folk', lyrics: four });
    const [q] = questions;
    expect(q).toMatchObject({ model: 'big', thinking: false, task: 'think' });
    expect(q.maxTokens).toBeLessThanOrEqual(800);
    for (const s of [q.system, q.shortSystem]) {
      expect(s).toContain(cub.name);
      expect(s).toContain('very curious and imaginative');
      expect(s).toMatch(/sad/);
    }
    expect(q.messages.at(-1)!.content).toContain('sing me a song about the rain');
  });

  it('never gives it its own words to recite', async () => {
    for (const daemon of DAEMONS.slice(0, 40)) {
      const { questions, how } = around('{}');
      await plan(daemon, blank(), 'sing', '', how);
      for (const text of [questions[0].system, questions[0].shortSystem]) for (const words of [daemon.said, daemon.entry]) if (words) expect(text).not.toContain(words.slice(0, 30));
    }
  });

  it.each([
    ['in a fence', '```json\n{"title":"T","style":"S","lyrics":"a b\\nc d"}\n```'],
    ['with talk round it', 'Here you are! {"title":"T","style":"S","lyrics":"a b\\nc d"} Enjoy.'],
    ['as a list of lines', '{"title":"T","style":["S"],"lyrics":["a b","c d"]}'],
    ['with real line breaks in it', '{"title":"T","style":"S","lyrics":"a b\nc d"}'],
    ['with markdown and things unseen', '{"title":"**T**","style":"S","lyrics":"# a​ b\\n* c d\\u202e\\u0007"}'],
  ])('reads an answer %s', async (_, text) => {
    expect(await plan(cub, blank(), 'sing', '', around(text).how)).toEqual({ title: 'T', style: 'S', lyrics: 'a b\nc d' });
  });

  it('keeps what a model says within bounds', async () => {
    const got = (await plan(cub, blank(), 'sing', '', around(JSON.stringify({ title: 'x y '.repeat(60), style: 'z, '.repeat(400), lyrics: 'la la la la\n'.repeat(90) })).how))!;
    expect(got.title.length).toBeLessThanOrEqual(60);
    expect(got.style.length).toBeLessThanOrEqual(300);
    expect(got.lyrics.split('\n').length).toBeLessThanOrEqual(24);
    const one = (await plan(cub, blank(), 'sing', '', around(JSON.stringify({ lyrics: 'a'.repeat(5000) })).how))!;
    expect(one.lyrics.length).toBeLessThanOrEqual(1500);
  });

  it('has a title and a style of its own when the model has none', async () => {
    const got = (await plan(cub, blank(), 'sing', '', around(JSON.stringify({ lyrics: four })).how))!;
    expect(got.title).toBe('Rain on the window');
    expect(got.style).toContain(part.key);
  });

  it.each(['', 'I would rather not.', '{"title":"T","lyrics":""}', '{"lyrics":"...\\n—"}', '{"lyrics":7}', '[]'])('is nothing, if no words came (%s)', async (text) => {
    expect(await plan(cub, blank(), 'sing', '', around(text).how)).toBe(null);
  });

  it('is nothing, if the model fails or runs on, and stops when told to', async () => {
    const fails: AskMind = async () => { throw new Error('x'); };
    expect(await plan(cub, blank(), 'sing', '', { ...around('').how, ask: fails })).toBe(null);
    const on: AskMind = async (_, hear, signal) => {
      while (!signal.aborted) { hear({ thinking: 'x'.repeat(500) }); await new Promise((ok) => setTimeout(ok, 0)); }
      throw new Error('stopped');
    };
    expect(await plan(cub, blank(), 'sing', '', { ...around('').how, ask: on })).toBe(null);
    let left = false;
    const hang: AskMind = (_, __, signal) => new Promise((_ok, no) => signal.addEventListener('abort', () => { left = true; no(new Error('stopped')); }));
    const stop = new AbortController();
    const going = plan(cub, blank(), 'sing', '', { ...around('').how, ask: hang, signal: stop.signal });
    stop.abort();
    expect(await going).toBe(null);
    expect(left).toBe(true);
  });
});

describe('a verse, set to its own melody', () => {
  it('has every word, in order, and keeps its time', () => {
    const v = verseOf(part, four)!;
    expect(v.sung.map(([w]) => w).join(' ')).toBe('Rain on the window Rain on the stair Soft little footsteps Going nowhere');
    expect(v.sung.every(([, at], i) => at < v.notes.length && (i === 0 ? at === 0 : at > v.sung[i - 1][1]))).toBe(true);
    expect(v.times).toBe(2); // two phrases in it, and four lines
    const beats = v.notes.reduce((t, [, b]) => t + b, 0);
    expect(beats).toBeCloseTo(2 * part.notes.reduce((t, [, b]) => t + b, 0));
  });
  it('leaves out what is only a label', () => {
    expect(verseOf(part, '[verse]\nRain on the window\n(chorus)\nRain')!.sung.map(([w]) => w)).toEqual(['Rain', 'on', 'the', 'window', 'chorus', 'Rain']);
  });
  it('is none, rather than lose a word', () => {
    expect(verseOf(part, 'word '.repeat(60))).toBe(null);
    expect(verseOf(part, 'a line of it\n'.repeat(14))).toBe(null);
    expect(verseOf(part, `rain ${'o'.repeat(30)}\nrain`)).toBe(null);
    expect(verseOf(part, '[verse]\n—')).toBe(null);
  });
  it.each(DAEMONS.map((d) => [d.name, d] as const))("%s's never asks the door for what it can't do", (_, d) => {
    const v = verseOf(ownSong(d)!, four);
    if (!v) return;
    expect(v.notes.length).toBeLessThanOrEqual(64);
    expect(v.sung.length).toBeLessThanOrEqual(48);
    expect(v.notes.every(([m, b]) => m >= 24 && m <= 108 && b > 0 && b <= 16)).toBe(true);
  });
  it('most can sing four short lines', () => {
    expect(DAEMONS.filter((d) => verseOf(ownSong(d)!, four)).length).toBeGreaterThan(380);
  });
});

it('songOf is what is kept of it: its words as they are, a title, and its melody as often as they are sung', () => {
  expect(songOf(cub, { title: ' ', style: 's', lyrics: `[verse]\n${four}` })).toEqual({ daemon: 1, title: 'Rain on the window', style: 's', lyrics: `[verse]\n${four}`, times: 2 });
  expect(songOf(cub, { title: 'T', style: '', lyrics: 'a line of it\n'.repeat(14) })).toMatchObject({ title: 'T', times: 1 });
});

describe('shape', () => {
  it('is whole seconds, and long enough for the words, within reason', () => {
    for (const d of DAEMONS) {
      const p = ownSong(d)!;
      const [short, long, longest] = ['la', four, 'a line of it\n'.repeat(100)].map((l) => shape(p, l));
      for (const { seconds, times } of [short, long, longest]) {
        expect(seconds).toBe(Math.ceil(times * secondsOf(p) - 1e-6));
        expect(seconds).toBeGreaterThanOrEqual(10);
        expect(seconds).toBeLessThanOrEqual(121);
      }
      expect(long.seconds).toBeGreaterThanOrEqual(16);
    }
  });
});

describe('check', () => {
  const p = (lyrics: string) => ({ title: 't', style: 's', lyrics });
  it('needs words', () => {
    for (const l of ['', ' \n ', '...', '[verse]\n[chorus]']) expect(check(cub, p(l), { door: true, other: true })).toBeTruthy();
    expect(check(cub, p('la'), { door: false, other: true })).toBe(null);
  });
  it('that are not too many, and fewer where there is only a singer of verses', () => {
    expect(check(cub, p('la '.repeat(2000)), { door: true, other: true })).toBeTruthy();
    expect(check(cub, p('a line of it\n'.repeat(14)), { door: true, other: true })).toBe(null);
    expect(check(cub, p('a line of it\n'.repeat(14)), { door: true, other: false })).toMatch(/four/);
    expect(check(cub, p(four), { door: true, other: false })).toBe(null);
  });
});

describe('make', () => {
  const sent: SongRequest[] = [];
  const start = async (r: SongRequest) => { sent.push(r); return JOB; };
  const go = async (lyrics: string, recipe = 'A small bright voice.') => {
    sent.length = 0;
    await make(cub, { title: 'Rain', style: 'slow folk', lyrics }, recipe, start);
    return sent[0];
  };

  it.each(['', '  \n', '...', '[verse]'])('never sends a song with no words (%j)', async (lyrics) => {
    await expect(go(lyrics)).rejects.toBeInstanceOf(NoWords);
    expect(sent).toEqual([]);
  });

  it("sends the words, with the daemon's melody exactly as long as the song", async () => {
    const r = await go(four);
    expect(r).toMatchObject({ title: 'Rain', lyrics: four, seconds: shape(part, four).seconds });
    const wav = Buffer.from(r.melody_b64!, 'base64');
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
    expect((wav.length - 44) / 2 / 22050).toBe(r.seconds);
    const one = Math.round(secondsOf(part) * 22050) * 2;
    expect(wav.subarray(44, 44 + one).equals(wav.subarray(44 + one, 44 + 2 * one))).toBe(true); // again and again
    expect(r.style).toContain('slow folk');
    expect(r.style).toMatch(/sung/);
    expect(r.style!.length).toBeLessThanOrEqual(400);
  });

  it('sends a verse to be sung too, when every word fits', async () => {
    const { notes, sung } = verseOf(part, four)!;
    expect((await go(four)).sing).toEqual({ recipe: 'A small bright voice.', bpm: part.bpm, ring: 2.5, notes, sung });
    expect((await go('a line of it\n'.repeat(14))).sing).toBeUndefined();
  });

  it('says DAEMONS as it is said, wherever it goes to be sung', async () => {
    const r = await go('The dae​mons sing\nDAEMON of mine', 'A daemon voice');
    expect(JSON.stringify(r)).not.toMatch(/daemon/i);
    expect(r.lyrics.split('\n')).toHaveLength(2);
  });

  it('keeps the sing part small', async () => {
    expect(JSON.stringify((await go(four, 'é'.repeat(4000))).sing).length).toBeLessThan(16_000);
  });

  it('goes to the gateway under whatever it is told', async () => {
    const heads: unknown[] = [];
    const gateway = new Gateway('http://localhost:1', 'k', { fetch: async (_, init) => { heads.push(init.headers); return new Response(JSON.stringify(JOB)); } });
    await make(cub, { title: '', style: '', lyrics: 'la' }, '', (r) => gateway.startSong(r, { allow: 'tiiny' }));
    expect(heads[0]).toMatchObject({ 'X-Allow': 'tiiny' });
  });
});
