// Who a daemon is, said to whichever model answers for it. Every word here is DRAFT, and is for a model: nobody else sees it.
import { personaOf, speciesFacts } from '../../vendor/companion/src/psyche/personaof';
import { personWords } from '../chat/turns';
import type { Mind } from '../mind/types';
import { feeling, moodWords, oneFeeling, personalityWords } from '../mind/words';
import type { Settings } from '../store/settings';
import type { Daemon } from './catalog';

const SHORT_MAX = 899; // characters, for this iPhone's own AI
const NAME_MAX = 40;
const ABOUT_MAX = 100;

type Said = Pick<Settings, 'instructions' | 'profile' | 'mind'>;

/** The system message: persona, personality, mood, how to speak, profile, default instructions. `short` is for a small mind. */
export function systemFor(daemon: Daemon, mind: Mind, settings: Said, { short, now = Date.now() }: { short: boolean, now?: number }): string {
  return short ? shortFor(daemon, mind, settings, now) : fullFor(daemon, mind, settings, now);
}

function fullFor({ id, name, said }: Daemon, mind: Mind, { instructions, profile, mind: cfg }: Said, now: number): string {
  const { off, words } = feeling(mind, now, cfg);
  return together([
    personaOf(speciesFacts(id, ''), { roomy: true, person: profile.name.trim() || 'the person you are talking with' }),
    `Two notes on ${name}, in which "it" is ${name} and "you" is the person.\nIts personality: ${personalityWords(mind.p)}.\n${moodWords(mind, now, cfg)}\n`
      + `Asked about itself, it speaks from its personality, seen through its mood, and at the heart of it is what it says of itself: "${said}"\n`
      + `Asked how it feels, it says so: its personality sets the manner, and the answer is ${off.length > 1 ? 'the one feeling that these make together' : 'this'}: ${words}.`,
    `Speak as ${name}, in the first person, as a creature would: plain words, usually one to three short sentences, and more only when more is needed. `
      + 'Say only what is said aloud: no actions, no stage directions, and not your name first. Help truly with what you are asked, in your own way, and never make up what you do not know.',
    personWords(profile),
    instructions.trim(),
  ]);
}

function shortFor({ name, types, said }: Daemon, mind: Mind, { instructions, profile, mind: cfg }: Said, now: number): string {
  const mood = (oneFeeling(mind, now, cfg) || 'yourself, at ease').replace(/\b(with|to) you$/, '$1 the person'); // here, "you" is the daemon
  const parts = [
    `You are ${name}, a ${types.join('/')} daemon, a small creature from the game DAEMONS. You say of yourself: "${said}"`,
    `Your nature: ${personalityWords(mind.p)}. Your mood now: ${mood}. Asked about yourself, speak from that nature, in that mood. Asked how you feel, say that mood.`,
    `Speak as ${name}, in the first person: one to three short, plain sentences.`,
    personWords({ name: cut(profile.name, NAME_MAX), about: cut(profile.about, ABOUT_MAX) }),
  ];
  const room = SHORT_MAX - together(parts).length - 2;
  return together([...parts, cut(instructions, room)]);
}

const together = (parts: string[]): string => parts.filter(Boolean).join('\n\n');

/** The start of it, in this many characters, with no emoji cut in half. */
function cut(text: string, most: number): string {
  const words = text.trim();
  if (words.length <= most) return words;
  let out = '';
  for (const letter of words) {
    if (out.length + letter.length >= most) break;
    out += letter;
  }
  return out && out + '…';
}
