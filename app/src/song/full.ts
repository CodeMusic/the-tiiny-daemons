// A song made to order: its words, shown and said yes to before anything is made (desk.ts), then made at home, sung, with the daemon's own
// melody behind. A song always has words: one with none is never sent. What a model wrote is only ever words: plain text, and not much of
// it. Every word here for a model is DRAFT, and so are those for a person.
import { SONGS, type SongPart } from '../../vendor/companion/src/damagotchi/ownsong';
import { phrasesOf, setLines } from '../../vendor/companion/src/damagotchi/singabout';
import { musicWords } from '../../vendor/companion/src/psyche/sing';
import { SONG_COMMAND } from '../commands/run';
import { fits } from '../commands/match';
import type { Daemon } from '../daemons/catalog';
import { AT_EASE, mindRead } from '../mind/core';
import type { Mind, MindConfig } from '../mind/types';
import { oneFeeling, moodWords, personalityWords } from '../mind/words';
import { askOnce, type AskMind } from '../minds/ask';
import type { Job, SongRequest } from '../net/gateway';
import type { NewSong } from '../store/chats';
import { sayable } from '../voice/words';
import { bitByBit, halved, making, ownSong, secondsOf } from './own';

export type Plan = { title: string, style: string, lyrics: string };
/** What could make a song now: a singing door, which sings a few short lines in the daemon's own voice, or something that makes whole songs. */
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

const LYRICS = /\blyrics[ \t]*:\s*/gi;
// What may come before it on a line, or in a sentence, that is only a heading.
const LEAD = /(?:^|[.!?,;])[^\p{L}\p{N}]*(?:(?:with|in|use|using|here[’']?s|here (?:is|are)|these are|and|the|my|these)[ \t]+)*$/iu;
// What gives the words themselves.
const GIVES = /\b(?:sing(?: (?:me|us))?(?: (?:this|these|it)(?: song)?)?|like this|it goes|(?:these|this|the|my|with|in|following) (?:words|lines|verses?|text|poem))[ \t]*:(?=\s|$)/i;
const TITLED = /\bsong[ \t]*:$/i; // what may have its title after it, on the same line
const DETAIL = /^[ \t]*(?:title|style|genre|mood|tempo|key|voice)[ \t]*:.*$/gim;

/** The words for a song, if they are in this: after "lyrics:", or three lines or more, less what asks for it. Just as they were. */
export function lyricsIn(text: string): string | null {
  for (const { 0: told, index } of text.matchAll(LYRICS)) {
    if (heads(text, index, told)) return text.slice(index + told.length).trimEnd() || null;
  }
  const words = withoutAsking(text);
  return words.split('\n').filter((l) => WORD.test(l)).length >= 3 ? words : null;
}

/** Whether "lyrics:", here, is a heading: on the first line, on a line that ends with it, or after no more than "here are the". Not once they have begun. */
function heads(text: string, at: number, told: string): boolean {
  const before = text.slice(0, at);
  const start = before.lastIndexOf('\n') + 1;
  const line = before.slice(start);
  const gives = GIVES.exec(before);
  if (gives) {
    const since = before.slice(gives.index + gives[0].length);
    const untitled = TITLED.test(gives[0]) ? since.replace(/^[^\n]*\n/, '\n') : since;
    const whole = told.includes('\n') ? untitled.replace(/[^\n]*$/, '') : untitled.replace(LEAD, '');
    if (WORD.test(whole.replace(DETAIL, ''))) return false;
  }
  return !WORD.test(before.slice(0, start)) || told.includes('\n') || LEAD.test(line);
}

const SONG = /\b(?:make|write) a song\b/i;
// "sing me a song", "sing about rain", "sing this", and not "sing me home".
const SING = /(?:^[^\p{L}\p{N}]*sing|\bsing(?= (?:me|us)\b))(?: (?:me|us))?(?: (?:an?|the|this|these|that|it|about|some|something|one|your|my|with|for)\b|\s*[.,!:]*\s*$)/iu;
const ENDS = /:[ \t]*$/;

/** It, less what asks for it, which comes before the words and is never looked for among them. */
function withoutAsking(text: string): string {
  const [, blank, first, rest] = /^(\s*?)([^\n]*\S[^\n]*)(?:\n|$)([\s\S]*)$/.exec(text) ?? [];
  if (first === undefined) return text;
  if (!SONG.test(first) && !SING.test(first)) {
    if (ENDS.test(first)) return rest.replace(/^(?:[ \t]*\n)+/, ''); // "with these words:"
    return blank + first.replace(/^\s*sing\b(?! (?:me|us)\b)[ \t,:]*/i, '') + text.slice(blank.length + first.length);
  }
  const after = /:[ \t]+(\S.*)$/.exec(first);
  if (after) return `${after[1]}\n${rest}`;
  const words = rest.replace(/^(?:[ \t]*\n)+/, '');
  return ENDS.test(first) ? words : words.replace(/^[^\n]*:[ \t]*\n+/, ''); // and "in these words:"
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
  makers: Makers;
  signal?: AbortSignal;
};

/** The song for what was asked: in its words, if it has them, or the daemon's. Null: no words came. */
export async function plan(daemon: Daemon, mind: Mind, text: string, { ask, cfg, model, thinking, makers, signal }: How): Promise<Plan | null> {
  const given = lyricsIn(text);
  if (given) return { title: firstLine(given), style: styleOf(daemon, mind, cfg), lyrics: given };
  const said = await askOnce(ask, {
    ...who(daemon, mind, cfg), messages: [{ role: 'user', content: wordsFor(text, makers.door) }], model, task: 'think', thinking, maxTokens: MAX_TOKENS,
  }, { ms: PLAN_MS, most: ANSWER_MOST, signal });
  const read = said && planIn(said.text);
  if (!read) return null;
  const lyrics = makers.door ? fitted(daemon, read.lyrics) : read.lyrics;
  return { title: read.title || firstLine(lyrics), style: read.style || styleOf(daemon, mind, cfg), lyrics };
}

const FEWEST = 4; // lines

/** As many of a model's own lines as the daemon's own voice could sing; all of them, if it couldn't even sing a few. */
function fitted(daemon: Daemon, lyrics: string): string {
  const song = ownSong(daemon);
  const lines = lyrics.split('\n');
  for (let n = lines.length; n > 0; n--) {
    const some = lines.slice(0, n).join('\n');
    if (n < lines.length && linesOf(some).length < FEWEST) break;
    if (song && verseOf(song, sayable(some))) return some.trimEnd();
  }
  return lyrics;
}

// Neither its entry nor what it says of itself: a model given those only says them back (daemons/prompt.ts).
function who({ name, types }: Daemon, mind: Mind, cfg: MindConfig): { system: string, shortSystem: string } {
  const state = mindRead(mind, Date.now(), cfg); // T-831: the core's reading of it
  const is = `You are ${name}, a ${types.join('/')} daemon: a small creature who sings. Your personality: ${personalityWords(state.nature)}.`;
  return {
    system: `${is} ${moodWords(state)} Let these colour the song without being named in it. ${ANSWER}`,
    shortSystem: `${is} Your mood now: ${oneFeeling(state)}. ${ANSWER}`,
  };
}

const ANSWER = 'Write new words of your own, never those of a song that exists. Answer with JSON only: {"title": two to five words, "style": up to fifteen words for a music model, such as its kind, instruments, pace and mood, "lyrics": the words, one sung line to a line}.';

const wordsFor = (text: string, door: boolean): string =>
  `I said to you: ${JSON.stringify(text.slice(0, ASKED_MOST))}\nWrite that song: ${door ? 'eight short lines, of three or four words each' : 'eight to twelve short lines, of four to eight words each'}, to be sung.`;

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
  const feels = oneFeeling(mindRead(mind, Date.now(), cfg));
  return ['a gentle song with a harp', song && `${song.key}, ${song.bpm} beats a minute`, feels !== AT_EASE && feels].filter(Boolean).join(', ');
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
export function songOf(daemon: Daemon, { title, style, lyrics }: Plan, door: boolean): NewSong {
  const song = ownSong(daemon);
  return { daemon: daemon.id, title: title.trim() || firstLine(lyrics), style, lyrics, times: song ? shape(song, sayable(lyrics).trim(), door).times : 1 };
}

export type Verse = { notes: [number, number][], sung: [string, number][], times: number };

const MARKED = /(?![︀-️])\p{M}/u;

/** The words set to its own melody, going on through it up to three `times`; twice, if they can. Null: not every word fits. */
export function verseOf(song: SongPart, lyrics: string): Verse | null {
  const lines = linesOf(lyrics.normalize('NFC'));
  if (!lines.length || lines.some((l) => MARKED.test(l))) return null; // what sings takes marks off letters
  const need = Math.ceil(lines.length / phrasesOf(song).length);
  for (const times of new Set([Math.min(need, 2), ...(need > 2 ? [3] : []), 1])) {
    const verse = setOver(song, lines, times);
    if (verse) return verse;
  }
  return null;
}

/** The lines set over so many times through it: one to a phrase, or where there are more, some together, by how long the phrase is. */
function setOver(song: SongPart, lines: string[], times: number): Verse | null {
  const room = Array.from({ length: times }, () => phrasesOf(song).map((p) => p.notes)).flat();
  let slots = lines;
  if (lines.length > room.length) {
    const all = room.reduce((sum, n) => sum + n, 0);
    let at = 0;
    let sofar = 0;
    slots = room.map((n, k) => {
      sofar += n;
      const to = Math.min(lines.length - (room.length - k - 1), Math.max(at + 1, Math.round((lines.length * sofar) / all)));
      return lines.slice(at, at = to).join(' ');
    });
  }
  const out: Verse = { notes: [], sung: [], times };
  const each = room.length / times;
  for (let i = 0; i < slots.length; i += each) {
    const some = slots.slice(i, i + each);
    const set = setLines(song, 1, some);
    const want = some.join(' ').split(/\s+/).map(bare).filter((w) => WORD.test(w));
    if (!set || set.sung.length !== want.length || set.sung.some(([w], n) => w !== want[n])) return null;
    for (const [word, note] of set.sung) out.sung.push([word, out.notes.length + note]);
    out.notes.push(...set.notes);
  }
  return out.sung.length && out.sung.length <= 48 && out.notes.length <= 64 ? out : null;
}

const bare = (word: string): string => word.replace(/[^\p{L}\p{N}'’.,;:!?-]/gu, ''); // as setLines leaves one

/** How long a song of these words is: its melody so many times over, and what is left of the last second. `verse`: what a door, if there is one, can sing. */
export function shape(song: SongPart, lyrics: string, door: boolean): { verse: Verse | null, times: number, seconds: number } {
  const one = secondsOf(song);
  const long = (times: number) => Math.max(SHORTEST_S, Math.ceil(times * one - 1e-6));
  const verse = door ? verseOf(song, lyrics) : null;
  if (verse) return { verse, times: verse.times, seconds: long(verse.times) };
  const lines = linesOf(lyrics);
  const count = Math.max(lines.length, lines.join(' ').split(/\s+/).length / 6);
  const want = Math.min(Math.max(LINE_S * (count + 1), SHORTEST_S), LONGEST_S);
  const times = Math.min(Math.ceil(want / one), Math.max(1, Math.floor(LONGEST_S / one)));
  return { verse, times, seconds: long(times) };
}

/** `door`: there is one to sing it. `model`: the Tiiny's, if it comes to that. `request`: what to ask after it by. */
type Making = { recipe: string, door: boolean, model: string, request: string };

/** Has it made: the job that does. Its melody is sent once through, and small. Throws NoWords, or whatever `start` does. */
export async function make(daemon: Daemon, { title, style, lyrics }: Plan, { recipe, door, model, request }: Making, start: (request: SongRequest) => Promise<Job>): Promise<Job> {
  const song = ownSong(daemon);
  const words = sayable(lyrics).trim();
  if (!song || !linesOf(words).length) throw new NoWords();
  const voice = sayable(recipe).trim();
  const { verse, times, seconds } = shape(song, words, door);
  const ever = new AbortController().signal;
  const melody = halved(await bitByBit(making(song), ever));
  return start({
    title: sayable(title), lyrics: words, seconds, melody_times: times,
    style: musicWords(`${sayable(style)}, sung clearly by one voice, vocals: ${voice}`).slice(0, CAPTION_MOST),
    melody_b64: await bitByBit(base64(melody), ever),
    ...(model && { model }),
    ...(request && { request }),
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
