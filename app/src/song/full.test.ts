import { describe, expect, it } from 'vitest';
import { DAEMONS, daemonOf } from '../daemons/catalog';
import { AXES } from '../mind/curve';
import type { Axis, Mind } from '../mind/types';
import type { AskMind, Question } from '../minds/ask';
import { Gateway, type Job, type SongRequest } from '../net/gateway';
import { defaultSettings } from '../store/settings';
import { asked, check, lyricsIn, type Makers, make, NoWords, plan, shape, songOf, verseOf } from './full';
import { phrasesOf } from '../../vendor/companion/src/damagotchi/singabout';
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
  return { questions, how: { ask, cfg, model: 'big', thinking: false, makers: { door: false, other: true } as Makers } };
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
  const three = 'Oh the river\nsing me home\nto the sea';
  it.each([
    ['after "lyrics:", though they have what asks in them', `My lyrics:\n${three}`],
    ['after what asks', `Sing me a song with these words:\n${three}`],
    ['after a request that says what it is of', `Make a song about rain\n${three}`],
    ['and after how, too', `Please write a song about rain\nin these words:\n${three}`],
    ['after "sing this"', `Sing this\n\n${three}`],
    ['after "sing" alone', `sing\n${three}`],
    ['with the first on the same line', `sing: ${three}`],
    ['with the first after what it is of', `Make a song about rain: ${three}`],
    ['with the first after "sing"', `sing ${three}`],
    ['with nothing before', three],
    ['with a blank line first', `\n${three}`],
  ])('are just those, %s', (_, text) => expect(lyricsIn(text)!.trim()).toBe(three));

  it('and a request is never one of them', () => {
    expect(lyricsIn('Make a song about rain\none\ntwo')).toBe(null);
    expect(lyricsIn('Make a song about rain\none\ntwo\nthree')).toBe('one\ntwo\nthree');
    expect(lyricsIn('Sing about the 10:30 train\nslow\nsad')).toBe(null);
  });

  it('and no line of them is taken for what asks', () => {
    expect(lyricsIn('Sing this:\nShe told me:\nstay\nby\nme')).toBe('She told me:\nstay\nby\nme');
    expect(lyricsIn('Sing this:\nhello\nI forgot the lyrics: la\nla')).toBe('hello\nI forgot the lyrics: la\nla');
    expect(lyricsIn('Sing this: hello\nLyrics: la\nla')).toBe('hello\nLyrics: la\nla');
    expect(lyricsIn('hello\nI forgot the lyrics: la\nla')).toBe('hello\nI forgot the lyrics: la\nla');
    expect(lyricsIn('with these words:\nhello\nlyrics:\nla\nla')).toBe('hello\nlyrics:\nla\nla');
  });

  it('but "lyrics:" on a line of its own, before any of them, still begins them', () => {
    expect(lyricsIn('Make a song about the 10:30 train\nslow and sad\nMy lyrics:\nla')).toBe('la');
    expect(lyricsIn('Sing about the 10:30 train. Lyrics: la')).toBe('la');
  });

  it.each([
    ['Make a song\nStyle: slow and sad\nLyrics:\nroses\nviolets', 'roses\nviolets'],
    ['Title: Rain\nLyrics:\nroses\nviolets', 'roses\nviolets'],
    ['Make a song. Style: slow. Lyrics: la la', 'la la'],
    ["Make a song about rain\nHere's the lyrics:\nroses\nviolets", 'roses\nviolets'],
    ['Make a song about rain\nHere\u2019s the lyrics: roses\nviolets', 'roses\nviolets'],
    ['Make a song about rain\nUse these lyrics:\nroses\nviolets', 'roses\nviolets'],
    ['Make a song about rain\nStyle: slow. Lyrics: roses\nviolets', 'roses\nviolets'],
    ['Make a song:\nStyle: slow\nLyrics:\nroses', 'roses'],
    ['Sing this:\nTitle: Rain\nHere are the lyrics:\nroses', 'roses'],
    ['Lyrics:\nroses\nlyrics: la', 'roses\nlyrics: la'],
    ['Sing this song: Rain\nLyrics:\na\nb', 'a\nb'],
    ['Sing this song: Rain\n\nLyrics: a\nb', 'a\nb'],
    ['sing me this song: Rain\nStyle: slow\nHere are the lyrics:\na\nb', 'a\nb'],
  ])('and "lyrics:" begins them, whatever came before: %j', (text, words) => expect(lyricsIn(text)).toBe(words));

  it.each(['Sing this:', 'Sing this song:', 'Sing me this:', 'sing:', 'with these words:', 'Make a song with the following words:', 'Make a song. It goes like this:'])('but not once they have begun: %s', (asks) => {
    expect(lyricsIn(`${asks}\nhello\nmy own\nlyrics:\nla`)).toBe('hello\nmy own\nlyrics:\nla');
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
    const got = await plan(cub, blank(), `Sing this:\n${words}`, how);
    expect(got!.lyrics).toBe(words);
    expect(got!.title).toBe('My DAEMONS — “ünder” _the_ hill');
    expect(got!.style).toBeTruthy();
    expect(questions).toEqual([]);
  });

  it('with none, asks the large model as the daemon is, not thinking, and only so long', async () => {
    const { questions, how } = around(JSON.stringify({ title: 'Rain', style: 'slow folk', lyrics: four }));
    const mind = blank({ p: { O: 8, C: 0, E: 0, A: 0, N: 0 }, sad: 9 });
    expect(await plan(cub, mind, 'sing me a song about the rain', how)).toEqual({ title: 'Rain', style: 'slow folk', lyrics: four });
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
      await plan(daemon, blank(), 'sing', how);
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
    expect(await plan(cub, blank(), 'sing', around(text).how)).toEqual({ title: 'T', style: 'S', lyrics: 'a b\nc d' });
  });

  it('keeps what a model says within bounds', async () => {
    const got = (await plan(cub, blank(), 'sing', around(JSON.stringify({ title: 'x y '.repeat(60), style: 'z, '.repeat(400), lyrics: 'la la la la\n'.repeat(90) })).how))!;
    expect(got.title.length).toBeLessThanOrEqual(60);
    expect(got.style.length).toBeLessThanOrEqual(300);
    expect(got.lyrics.split('\n').length).toBeLessThanOrEqual(24);
    const one = (await plan(cub, blank(), 'sing', around(JSON.stringify({ lyrics: 'a'.repeat(5000) })).how))!;
    expect(one.lyrics.length).toBeLessThanOrEqual(1500);
  });

  it('has a title and a style of its own when the model has none', async () => {
    const got = (await plan(cub, blank(), 'sing', around(JSON.stringify({ lyrics: four })).how))!;
    expect(got.title).toBe('Rain on the window');
    expect(got.style).toContain(part.key);
  });

  it.each(['', 'I would rather not.', '{"title":"T","lyrics":""}', '{"lyrics":"...\\n—"}', '{"lyrics":7}', '[]'])('is nothing, if no words came (%s)', async (text) => {
    expect(await plan(cub, blank(), 'sing', around(text).how)).toBe(null);
  });

  it('is nothing, if the model fails or runs on, and stops when told to', async () => {
    const fails: AskMind = async () => { throw new Error('x'); };
    expect(await plan(cub, blank(), 'sing', { ...around('').how, ask: fails })).toBe(null);
    const on: AskMind = async (_, hear, signal) => {
      while (!signal.aborted) { hear({ thinking: 'x'.repeat(500) }); await new Promise((ok) => setTimeout(ok, 0)); }
      throw new Error('stopped');
    };
    expect(await plan(cub, blank(), 'sing', { ...around('').how, ask: on })).toBe(null);
    let left = false;
    const hang: AskMind = (_, __, signal) => new Promise((_ok, no) => signal.addEventListener('abort', () => { left = true; no(new Error('stopped')); }));
    const stop = new AbortController();
    const going = plan(cub, blank(), 'sing', { ...around('').how, ask: hang, signal: stop.signal });
    stop.abort();
    expect(await going).toBe(null);
    expect(left).toBe(true);
  });
});

describe('a verse, set to its own melody', () => {
  const eight = 'the gutters hum tonight\na river finds me\nI count the drops\nand each one talks\noh stay a while\na puddle for me\nthe window is wet\nI read in bed';
  const beats = (notes: readonly (readonly number[])[]) => notes.reduce((t, [, b]) => t + b, 0);

  it('has every word, in order, and keeps its time', () => {
    const v = verseOf(part, four)!;
    expect(v.sung.map(([w]) => w).join(' ')).toBe('Rain on the window Rain on the stair Soft little footsteps Going nowhere');
    expect(v.times).toBe(2); // two phrases in it, and four lines
    expect(beats(v.notes)).toBeCloseTo(2 * beats(part.notes));
  });
  it('goes on through the melody again: eight short lines in two rounds, or else three or one', () => {
    const all = DAEMONS.map((d) => verseOf(ownSong(d)!, eight)?.times);
    expect(all).not.toContain(undefined);
    expect(new Set(all)).toEqual(new Set([2, 3]));
    expect(all.filter((t) => t === 2).length).toBeGreaterThan(380);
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
  it('or any of one: what is written with marks of its own the door would spoil', () => {
    for (const words of ['बारिश की रात', 'ฝนตกที่บ้าน', 'café q̃']) expect(verseOf(part, words)).toBe(null);
    expect(verseOf(part, 'café olé ❤️')!.sung.map(([w]) => w)).toEqual(['café', 'olé']);
  });
  it.each(DAEMONS.map((d) => [d.name, d] as const))("%s's never asks the door for what it can't do", (_, d) => {
    for (const words of ['la', four, eight, `${eight}\n${four}`]) {
      const v = verseOf(ownSong(d)!, words);
      if (!v) continue;
      expect(v.times).toBeLessThanOrEqual(3);
      expect(v.notes.length).toBeLessThanOrEqual(64);
      expect(v.sung.length).toBeLessThanOrEqual(48);
      expect(v.sung.every(([w, at], i) => w.length <= 24 && at < v.notes.length && (i === 0 ? at === 0 : at > v.sung[i - 1][1]))).toBe(true);
      expect(v.notes.every(([m, b]) => m >= 24 && m <= 108 && b > 0 && b <= 16)).toBe(true);
      expect(beats(v.notes)).toBeLessThanOrEqual(v.times * beats(ownSong(d)!.notes) + 1e-6);
      expect(v.sung.map(([w]) => w).join(' ')).toBe(words.replace(/\n/g, ' '));
    }
  });
});

describe('with a singing door, the daemon writes what it can sing in its own voice', () => {
  const said = (lyrics: string) => around(JSON.stringify({ title: 'T', style: 'S', lyrics }));
  const lines = (n: number, words: string) => Array(n).fill(words).join('\n');

  it.each([true, false])('whatever else is there (%s)', async (other) => {
    const { questions, how } = said(lines(8, 'the rain is here'));
    const got = (await plan(cub, blank(), 'sing', { ...how, makers: { door: true, other } }))!;
    expect(questions[0].messages[0].content).toMatch(/eight short lines, of three or four words/);
    expect(verseOf(part, got.lyrics)).not.toBe(null);
    const sent: SongRequest[] = [];
    await make(cub, got, { recipe: 'v', door: true, model: '', request: '' }, async (r) => { sent.push(r); return JOB; });
    expect(sent[0].sing).toBeDefined();
  });
  it('and without one, writes a longer song', async () => {
    const { questions, how } = said(four);
    await plan(cub, blank(), 'sing', { ...how, makers: { door: false, other: true } });
    expect(questions[0].messages[0].content).toMatch(/eight to twelve/);
  });
  it('and keeps only as many of its own lines as fit, if it went on', async () => {
    const got = (await plan(cub, blank(), 'sing', { ...said(`[verse]\n${lines(14, 'the rain is here')}`).how, makers: { door: true, other: true } }))!;
    expect(verseOf(part, got.lyrics)).not.toBe(null);
    expect(got.lyrics.split('\n').filter((l) => !l.startsWith('[')).length).toBeGreaterThanOrEqual(8);
  });
  it('but never fewer of those it was given', async () => {
    const words = lines(14, 'the rain is here');
    expect((await plan(cub, blank(), `sing this:\n${words}`, { ...said('').how, makers: { door: true, other: true } }))!.lyrics).toBe(words);
  });
});

it('songOf is what is kept of it: its words as they are, a title, and its melody as often as they are sung', () => {
  expect(songOf(cub, { title: ' ', style: 's', lyrics: `[verse]\n${four}` }, true)).toEqual({ daemon: 1, title: 'Rain on the window', style: 's', lyrics: `[verse]\n${four}`, times: 2 });
  expect(songOf(cub, { title: 'T', style: '', lyrics: 'a line of it\n'.repeat(14) }, true).title).toBe('T');
});

describe('shape', () => {
  it('is whole seconds, and long enough for the words, within reason', () => {
    for (const d of DAEMONS) {
      const p = ownSong(d)!;
      const [short, long, longest] = ['la', four, 'a line of it\n'.repeat(100)].map((l) => shape(p, l, false));
      for (const { seconds, times } of [short, long, longest]) {
        expect(seconds).toBe(Math.ceil(times * secondsOf(p) - 1e-6));
        expect(seconds).toBeGreaterThanOrEqual(10);
        expect(seconds).toBeLessThanOrEqual(121);
      }
      expect(long.seconds).toBeGreaterThanOrEqual(16);
      const sung = shape(p, four, true); // the same rounds, whoever sings them
      expect(sung.times).toBe(verseOf(p, four)!.times);
      expect(sung.times).toBe(songOf(d, { title: '', style: '', lyrics: four }, true).times);
      expect(sung.seconds).toBe(Math.max(10, Math.ceil(sung.times * secondsOf(p) - 1e-6)));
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
  const go = async (lyrics: string, recipe = 'A small bright voice.', door = true) => {
    sent.length = 0;
    await make(cub, { title: 'Rain', style: 'slow folk', lyrics }, { recipe, door, model: 'a/music', request: 'f'.repeat(32) }, start);
    return sent[0];
  };

  it.each(['', '  \n', '...', '[verse]'])('never sends a song with no words (%j)', async (lyrics) => {
    await expect(go(lyrics)).rejects.toBeInstanceOf(NoWords);
    expect(sent).toEqual([]);
  });

  it("sends the words, with the daemon's melody exactly as long as the song", async () => {
    for (const door of [true, false]) {
      const r = await go(four, '', door);
      const { times, seconds } = shape(part, four, door);
      expect(r).toMatchObject({ title: 'Rain', lyrics: four, seconds, melody_times: times, model: 'a/music', request: 'f'.repeat(32) });
      const wav = Buffer.from(r.melody_b64!, 'base64');
      expect(wav.subarray(0, 4).toString()).toBe('RIFF');
      expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
      const rate = wav.readUInt32LE(24);
      expect(rate).toBe(11025);
      expect((wav.length - 44) / 2 / rate).toBeCloseTo(secondsOf(part), 2); // once: the gateway goes through it again
    }
    const r = await go(four);
    expect(r.style).toContain('slow folk');
    expect(r.style).toMatch(/sung/);
    expect(r.style!.length).toBeLessThanOrEqual(400);
  });

  it('sends little enough for a slow line, however long the song', async () => {
    let most = 0;
    for (const d of [...DAEMONS].sort((a, b) => secondsOf(ownSong(b)!) - secondsOf(ownSong(a)!)).slice(0, 3)) {
      await make(d, { title: 'T', style: 'S', lyrics: 'a line of it\n'.repeat(40) }, { recipe: 'v', door: false, model: '', request: '' }, async (r) => { most = Math.max(most, JSON.stringify(r).length); return JOB; });
    }
    expect(most).toBeLessThan(700_000);
  });

  it('asks for no voice of its own where nothing has one', async () => {
    expect((await go(four, 'v', false)).sing).toBeUndefined();
  });

  it('sends the door its own notes, and the new words, a syllable to a note', async () => {
    const { notes, sung } = (await go(phrasesOf(part).map((p) => 'la '.repeat(p.notes).trim()).join('\n'))).sing as { notes: [number, number][], sung: [string, number][] };
    expect(notes).toEqual(part.notes.map(([pitch, beats]) => [pitch, beats]));
    expect(sung).toEqual(part.notes.map((_, i) => ['la', i]));
    const two = (await go('lala la')).sing as { sung: [string, number][] };
    expect(two.sung.length).toBe(2);
    expect(two.sung[1][1]).toBeGreaterThanOrEqual(2); // past both of the first word's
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
    await make(cub, { title: '', style: '', lyrics: 'la' }, { recipe: '', door: true, model: '', request: '' }, (r) => gateway.startSong(r, { allow: 'tiiny' }));
    expect(heads[0]).toMatchObject({ 'X-Allow': 'tiiny' });
  });
});
