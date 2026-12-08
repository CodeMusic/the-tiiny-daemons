// This iPhone's own AI, for when home can't answer. Small: its window is 4,096 tokens, and what is asked and answered shares it.
import type { PhoneMind } from '../../modules/phone-mind';
import { CutOff } from '../net/sse';
import type { AskMind, Question, Turn } from './ask';

/** unable: it can't answer anything now. refused: not that. full: that was too much for it. failed: it stopped. */
export type PhoneFaultKind = 'unable' | 'refused' | 'full' | 'failed';

export class PhoneFault extends Error {
  override name = 'PhoneFault';
  constructor(readonly kind: PhoneFaultKind) {
    super(kind);
  }
}

const ROOM = 3000; // tokens to ask with, which leaves about 1,000 for the answer
const SYSTEM_ROOM = 800;
const PER_TURN = 10; // what marks it as a turn

let asked = 0;

export const askPhone = (mind: PhoneMind | null): AskMind => async (question, onDelta, signal) => {
  if (!mind || !await mind.available().catch(() => false)) throw new PhoneFault('unable');
  if (signal.aborted) throw new CutOff('stopped');

  const id = ++asked;
  let text = '';
  const words = mind.addListener('words', (e) => {
    if (e.id !== id || e.text.length <= text.length || !e.text.startsWith(text)) return;
    if (!text) onDelta({ by: 'phone' });
    onDelta({ text: e.text.slice(text.length) });
    text = e.text;
  });
  const stop = () => mind.stop(id);
  signal.addEventListener('abort', stop);
  try {
    const { system, turns, said } = fitPhone(question);
    return { text: await mind.think(id, system, turns, said), by: 'phone' };
  } catch (e) {
    if (signal.aborted) throw new CutOff('stopped');
    const code = (e as { code?: unknown } | null)?.code;
    throw new PhoneFault(code === 'refused' || code === 'full' ? code : 'failed');
  } finally {
    words.remove();
    signal.removeEventListener('abort', stop);
  }
};

/** What of a question fits: who it is to be, as many of the newest turns as there is room for, and always what is being asked. */
export function fitPhone({ system, shortSystem, messages }: Question): { system: string, turns: Turn[], said: string } {
  const who = shorten(shortSystem || system, SYSTEM_ROOM);
  let left = ROOM - tokens(who);
  const said = shorten(messages.at(-1)?.content ?? '', left, true);
  left -= tokens(said);

  let from = messages.length - 1;
  while (from > 0 && (left -= tokens(messages[from - 1].content) + PER_TURN) >= 0) from--;
  const turns = messages.slice(Math.max(from, 0), -1);
  if (turns[0]?.role === 'assistant') turns.shift(); // an answer to nothing
  return { system: who, turns, said };
}

/** About how many tokens, guessed high: three letters or spaces to one, and one for each digit, mark, emoji or CJK character. */
export function tokens(text: string): number {
  let n = 0;
  for (const c of text) n += cost(c);
  return Math.ceil(n);
}

const cost = (c: string): number => (c < '⺀' && /[\p{L}\p{M}\s]/u.test(c) ? 1 / 3 : c.length);

/** The start of text, or its start and its end, in this many tokens. */
function shorten(text: string, most: number, ends = false): string {
  if (tokens(text) <= most) return text;
  const letters = Array.from(text);
  const room = most - 4; // the dots, and rounding
  const start = take(letters, ends ? room / 2 : room);
  return start + '\n…\n' + (ends ? Array.from(take(letters.reverse(), room / 2)).reverse().join('') : '');
}

function take(letters: string[], most: number): string {
  let n = 0;
  const end = letters.findIndex((c) => (n += cost(c)) > most);
  return letters.slice(0, end < 0 ? letters.length : end).join('');
}
