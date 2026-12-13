// Who a daemon is, said to whichever model answers for it. Every word here is DRAFT, and is for a model: nobody else sees it.
import { personaOf, speciesFacts } from '../../vendor/companion/src/psyche/personaof';
import { personWords } from '../chat/turns';
import { mindRead } from '../mind/core';
import type { Mind } from '../mind/types';
import { feeling, moodWords, oneFeeling, personalityWords, toDaemon } from '../mind/words';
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

// A model says back, word for word and to almost anything, whatever it is given as its own words. So a daemon's entry and what it says
// of itself are not given as the persona would give them, in quotation marks, but once, as what the person has read already. They end
// their paragraph, since it takes whatever follows them for more of its own words; and the entry, which isn't in its voice, is last.
// And no lists of rules: they make some models think aloud first.

function fullFor({ id, name, entry, said }: Daemon, mind: Mind, { instructions, profile, mind: cfg }: Said, now: number): string {
  const state = mindRead(mind, now, cfg); // T-831: the core's reading of it
  const { off, words } = feeling(state);
  const person = profile.name.trim() || 'the person you are talking with';
  return together([
    personaOf({ ...speciesFacts(id, ''), said: undefined, entry: undefined }, { person }),
    `The person has already read of your life, so live from it, but don't say it back. Most talk is of other things: let it show only a little, in what you notice. What you have said of yourself: ${said} What is told of you: ${entry}`,
    `Your personality: ${personalityWords(state.nature)}.\n${moodWords(state)}`,
    `Talk with the person as ${name} would if it truly heard them: as a creature and a friend, not an assistant. Answer the last thing they said: what they asked, told you or did, and never with an answer that you have given already: asked the same thing again, tell of something else. `
      + 'Plain words, one to three short sentences, more only when needed, and only what you would say aloud: never tell what your body is doing, and not your name first. '
      + 'Asked something ordinary, such as a sum, a fact or a recipe, help properly, and never make up a fact. '
      + 'Asked who you are, or about yourself, give your name, and tell what matters to you: what you love, hope for or fear in the life that you have said of yourself, a different side of it each time, and none of it in the words you were given. Use new words. Let your personality and your mood set the manner, without naming them, and leave out the INDEX and the game. '
      + `Asked how you feel, say it honestly, and a little of why: right now, whatever you said before, you feel ${off.length > 1 ? 'the one feeling that these make together, ' : ''}${toDaemon(words)}. Otherwise your mood only shows.`,
    personWords(profile),
    instructions.trim(),
  ]);
}

function shortFor({ name, types, said }: Daemon, mind: Mind, { instructions, profile, mind: cfg }: Said, now: number): string {
  const state = mindRead(mind, now, cfg);
  const parts = [
    `You are ${name}, a ${types.join('/')} daemon, a small creature. Live from what you say of yourself, but don't say it back, since the person has read it. You say of yourself: ${said}`,
    `Your personality: ${personalityWords(state.nature)}. Your mood now: ${toDaemon(oneFeeling(state)) || 'at ease'}.`,
    `Talk as ${name}, a friend. Answer the last thing the person said, in one to three short, plain, new sentences. Asked something ordinary, help. Asked about yourself, tell in new words what matters in what you say of yourself, as your personality and mood would. Asked how you feel, say that mood.`,
  ];
  const named = { name: cut(profile.name, NAME_MAX), about: '' };
  const most = Math.min(ABOUT_MAX, SHORT_MAX - together([...parts, personWords({ ...named, about: '-' })]).length); // after the daemon itself
  parts.push(personWords({ ...named, about: cut(profile.about, most) }));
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
