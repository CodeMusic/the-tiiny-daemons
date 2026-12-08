// Whether a message fits a command. These are the home computer's own rules, written out at the top of
// gateway/tiinygate/commands.py: change both together, with shared/command_cases.json, which tests both.

export type Rule = { test: 'starts' | 'contains' | 'ends' | 'is', words: string };
export type When = { match: 'any' | 'all', rules: Rule[] };

type Word = { word: string, start: number, end: number };
type Place = { start: number, end: number };

const APOSTROPHES = /[‘’ʼ＇]/g;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:'[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu;
const BEFORE = /[ \t\n\r ,;:\-–—"'“”‘’«»([¿¡]+$/;
const AFTER = /^[,.;:!?…\-–—"'“”‘’«»)\]]+/;
const SPACE_BEFORE = /^[ \t\n\r ]+/;
const SPACE_AFTER = /[ \t\n\r ]+$/;
const DASH = /^[-–—]+(?=[ \t\n\r ]|$)/;
const SOMETHING = /[^\p{P}\p{Z}\p{Cc}\p{Cf}]/u;

/** The rest of the message, once the first rule that fits is taken off; null: no fit. */
export function fits({ match, rules }: When, text: string): string | null {
  const said = wordsOf(text);
  const places = rules.map((rule) => find(rule, said));
  if (match === 'all' && places.includes(null)) return null;
  const place = places.find((p) => p !== null);
  return place ? without(text, place) : null;
}

/** The first that fits, in the order given. */
export function first<C extends When>(commands: readonly C[], text: string): { command: C, rest: string } | null {
  for (const command of commands) {
    const rest = fits(command, text);
    if (rest !== null) return { command, rest };
  }
  return null;
}

function wordsOf(text: string): Word[] {
  return [...text.replace(APOSTROPHES, "'").matchAll(WORD)].map(({ 0: word, index }) => ({
    word: word.toLowerCase().normalize('NFC'), start: index, end: index + word.length,
  }));
}

function find({ test, words }: Rule, said: Word[]): Place | null {
  const want = wordsOf(words);
  const spare = said.length - want.length;
  if (!want.length || spare < 0) return null;
  const here = (at: number) => want.every((w, i) => w.word === said[at + i].word);
  let at = -1;
  if (test === 'starts' || (test === 'is' && !spare)) at = here(0) ? 0 : -1;
  if (test === 'ends') at = here(spare) ? spare : -1;
  if (test === 'contains') {
    at = 0;
    while (at <= spare && !here(at)) at++;
    if (at > spare) at = -1;
  }
  return at < 0 ? null : { start: said[at].start, end: said[at + want.length - 1].end };
}

function without(text: string, { start, end }: Place): string {
  const before = text.slice(0, start).replace(BEFORE, '');
  const after = text.slice(end).replace(AFTER, '').replace(SPACE_BEFORE, '').replace(DASH, '');
  return [before, after].map((t) => (SOMETHING.test(t) ? t.replace(SPACE_BEFORE, '').replace(SPACE_AFTER, '') : '')).filter(Boolean).join(' ');
}
