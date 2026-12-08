// A song made to order: its words, shown and said yes to before anything is made (desk.ts), then made at home, sung, with the daemon's own
// melody behind. A song always has words: one with none is never sent. What a model wrote is only ever words: plain text, and not much of
// it. Every word here for a model is DRAFT, and so are those for a person.
import { SONGS, type SongPart } from '../../vendor/companion/src/damagotchi/ownsong';
import { phrasesOf, setLines } from '../../vendor/companion/src/damagotchi/singabout';
import { musicWords } from '../../vendor/companion/src/psyche/sing';
import { SONG_COMMAND } from '../commands/run';
import { fits } from '../commands/match';
import type { Daemon } from '../daemons/catalog';
import type { Mind, MindConfig } from '../mind/types';
import { oneFeeling, moodWords, personalityWords, toDaemon } from '../mind/words';
import { askOnce, type AskMind } from '../minds/ask';
import type { Job, SongRequest } from '../net/gateway';
import type { NewSong } from '../store/chats';
import { sayable } from '../voice/words';
import { bitByBit, looped, making, ownSong, secondsOf } from './own';

export type Plan = { title: string, style: string, lyrics: string };
/** What could make a song now: a singing door, which sings a verse and no more, or something that makes whole songs. */
export type Makers = { door: boolean, other: boolean };

export class NoWords extends Error {}

const TITLE_MOST = 60;
const STYLE_MOST = 300;
// Of a model's lyrics; a person may give more.
const LINES_MOST = 24;
const LYRICS_MOST = 1500;
const GIVEN_MOST = 4000;
const CAPTION_MOST = 400;
const RECIPE_MOST = 1500; // the door's own
const ASKED_MOST = 1000;
const MAX_TOKENS = 700;
const ANSWER_MOST = 6000; // letters, with any thinking
const PLAN_MS = 90_000;
const LINE_S = 4; // a line's singing
const SHORTEST_S = 10; // as the gateway has it
const LONGEST_S = 120;

export const asked = (text: string): boolean => fits(SONG_COMMAND, text) !== null;

/** The words for a song, if they are in this: after "lyrics:", or three lines or more. Just as they were. */
export function lyricsIn(text: string): string | null {
  const told = /\blyrics[ \t]*:\s*/i.exec(text);
  if (told) return text.slice(told.index + told[0].length).trimEnd() || null;
  const at = /^[^\n]*:[ \t]*\n+/.exec(text); // "with these words:"
  const words = at ? text.slice(at[0].length) : text;
  return words.split('\n').filter((l) => WORD.test(l)).length >= 3 ? words : null;
}

const WORD = /[\p{L}\p{N}]/u;
const TAG = /^\s*\[[^\]]*\]\s*$/; // [chorus]

/** The lines of it that are sung. */
const linesOf = (lyrics: string): string[] => lyrics.split('\n').filter((l) => WORD.test(l) && !TAG.test(l));

type How = {
  /** It goes wherever the chat's own words may. */
  ask: AskMind;
  cfg: MindConfig;
  /** The large thinking model, and whether it can be told to think or not. */
  model: string, thinking?: boolean;
  /** There is only a singing door. */
  short: boolean;
  signal?: AbortSignal;
};

/** The song for what was asked: in its words, if `given` (it, without what asks) is those, or the daemon's. Null: no words came. */
export async function plan(daemon: Daemon, mind: Mind, text: string, given: string, { ask, cfg, model, thinking, short, signal }: How): Promise<Plan | null> {
  const lyrics = lyricsIn(given);
  if (lyrics) return { title: firstLine(lyrics), style: styleOf(daemon, mind, cfg), lyrics };
  const said = await askOnce(ask, {
    ...who(daemon, mind, cfg), messages: [{ role: 'user', content: wordsFor(text, short) }], model, task: 'think', thinking, maxTokens: MAX_TOKENS,
  }, { ms: PLAN_MS, most: ANSWER_MOST, signal });
  const read = said && planIn(said.text);
  return read && { ...read, title: read.title || firstLine(read.lyrics), style: read.style || styleOf(daemon, mind, cfg) };
}

// Neither its entry nor what it says of itself: a model given those only says them back (daemons/prompt.ts).
function who({ name, types }: Daemon, mind: Mind, cfg: MindConfig): { system: string, shortSystem: string } {
  const now = Date.now();
  const is = `You are ${name}, a ${types.join('/')} daemon: a small creature who sings. Your personality: ${personalityWords(mind.p)}.`;
  return {
    system: `${is} ${moodWords(mind, now, cfg)} Let these colour the song without being named in it. ${ANSWER}`,
    shortSystem: `${is} Your mood now: ${toDaemon(oneFeeling(mind, now, cfg)) || 'at ease'}. ${ANSWER}`,
  };
}

const ANSWER = 'Write new words of your own, never those of a song that exists. Answer with JSON only: {"title": two to five words, "style": up to fifteen words for a music model, such as its kind, instruments, pace and mood, "lyrics": the words, one sung line to a line}.';

const wordsFor = (text: string, short: boolean): string =>
  `I said to you: ${JSON.stringify(text.slice(0, ASKED_MOST))}\nWrite that song: ${short ? 'four short lines, of four to seven words each' : 'eight to twelve short lines, of four to eight words each'}, to be sung.`;

/** What a model wrote, as plain words and no more than so many. */
function planIn(text: string): Plan | null {
  const json = /\{[\s\S]*\}/.exec(text)?.[0].replace(/"(?:[^"\\]|\\.)*"/gs, (s) => s.replace(/\r?\n/g, '\\n'));
  let said: Record<string, unknown>;
  try {
    said = JSON.parse(json ?? '');
  } catch {
    return null;
  }
  const words = (x: unknown, by: string) => (typeof x === 'string' ? x : Array.isArray(x) ? x.filter((l) => typeof l === 'string').join(by) : '');
  const lyrics = cut(words(said.lyrics, '\n').split('\n').map(tidy).join('\n').replace(/\n{3,}/g, '\n\n').trim().split('\n').slice(0, LINES_MOST).join('\n'), LYRICS_MOST);
  if (!linesOf(lyrics).length) return null;
  return { title: cut(tidy(words(said.title, ' ')), TITLE_MOST), style: cut(tidy(words(said.style, ', ')), STYLE_MOST), lyrics };
}

const tidy = (line: string): string => line.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (/\s/.test(c) ? ' ' : '')).replace(/^\s*(?:[#>*•-]+\s+)+/, '').replace(/\*+|`+/g, '').replace(/\s+/g, ' ').trim();

const cut = (text: string, most: number): string => (text.length <= most ? text : text.slice(0, most).replace(/[\ud800-\udbff]$/, '').trim());

const firstLine = (lyrics: string): string => cut((linesOf(lyrics)[0] ?? '').replace(/\s+/g, ' ').trim(), TITLE_MOST);

function styleOf(daemon: Daemon, mind: Mind, cfg: MindConfig): string {
  const song = ownSong(daemon);
  return ['a gentle song with a harp', song && `${song.key}, ${song.bpm} beats a minute`, toDaemon(oneFeeling(mind, Date.now(), cfg))].filter(Boolean).join(', ');
}

// DRAFT, all of them.
const EMPTY = 'A song needs some words.';
const LONG = 'These words are too long for a song. Try fewer.';
const DOOR = "These words are too long for what can sing at home now. Try four short lines.";

/** What is wrong with its words; null: nothing. */
export function check(daemon: Daemon, { lyrics }: Plan, makers: Makers): string | null {
  if (!linesOf(lyrics).length) return EMPTY;
  if (lyrics.length > GIVEN_MOST) return LONG;
  const song = ownSong(daemon);
  return makers.other || (song && verseOf(song, sayable(lyrics))) ? null : DOOR;
}

/** It, to be kept; and, if only a voice comes, how often its melody is gone through behind that. */
export function songOf(daemon: Daemon, { title, style, lyrics }: Plan): NewSong {
  const song = ownSong(daemon);
  return { daemon: daemon.id, title: title.trim() || firstLine(lyrics), style, lyrics, times: (song && verseOf(song, sayable(lyrics)))?.times ?? 1 };
}

export type Verse = { notes: [number, number][], sung: [string, number][], times: number };

/** The words set to its own melody, a line to each phrase, and the melody as many `times` as that takes. Null: not every word fits. */
export function verseOf(song: SongPart, lyrics: string): Verse | null {
  const lines = linesOf(lyrics);
  const at = phrasesOf(song).length;
  const out: Verse = { notes: [], sung: [], times: Math.ceil(lines.length / at) };
  for (let i = 0; i < lines.length; i += at) {
    const some = lines.slice(i, i + at);
    const set = setLines(song, 1, some);
    const want = some.join(' ').split(/\s+/).map(bare).filter((w) => WORD.test(w));
    if (!set || set.sung.length !== want.length || set.sung.some(([w], n) => w !== want[n])) return null;
    for (const [word, note] of set.sung) out.sung.push([word, out.notes.length + note]);
    out.notes.push(...set.notes);
  }
  return out.sung.length && out.sung.length <= 48 && out.notes.length <= 64 ? out : null;
}

const bare = (word: string): string => word.replace(/[^\p{L}\p{N}'’.,;:!?-]/gu, ''); // as setLines leaves one

/** How long a song of these words is: its melody so many times over, and what is left of the last second. */
export function shape(song: SongPart, lyrics: string): { times: number, seconds: number } {
  const lines = linesOf(lyrics);
  const count = Math.max(lines.length, lines.join(' ').split(/\s+/).length / 6);
  const one = secondsOf(song);
  const want = Math.min(Math.max(LINE_S * (count + 1), SHORTEST_S), LONGEST_S);
  const times = Math.min(Math.ceil(want / one), Math.max(1, Math.floor(LONGEST_S / one)));
  return { times, seconds: Math.ceil(times * one - 1e-6) };
}

/** Has it made: the job that does. Throws NoWords, or whatever `start` does. */
export async function make(daemon: Daemon, { title, style, lyrics }: Plan, recipe: string, start: (request: SongRequest) => Promise<Job>): Promise<Job> {
  const song = ownSong(daemon);
  const words = sayable(lyrics).trim();
  if (!song || !linesOf(words).length) throw new NoWords();
  const voice = sayable(recipe).trim();
  const { times, seconds } = shape(song, words);
  const ever = new AbortController().signal;
  const melody = looped(await bitByBit(making(song), ever), times, seconds);
  const verse = verseOf(song, words);
  return start({
    title: sayable(title), lyrics: words, seconds,
    style: musicWords(`${sayable(style)}, sung clearly by one voice, vocals: ${voice}`).slice(0, CAPTION_MOST),
    melody_b64: await bitByBit(base64(melody), ever),
    ...(verse && { sing: { recipe: voice.slice(0, RECIPE_MOST), bpm: song.bpm, ring: SONGS.ring ?? 2.5, notes: verse.notes, sung: verse.sung } }),
  });
}

const PIECE = 3 * 2048; // bytes: a whole number of threes

function* base64(bytes: Uint8Array): Generator<void, string> {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += PIECE) {
    out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + PIECE))));
    yield;
  }
  return out.join('');
}
