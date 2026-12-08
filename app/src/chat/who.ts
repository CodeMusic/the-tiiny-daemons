import { sayable } from '../voice/words';
import { spans } from './blocks';

// DRAFT words, only heard.
export const YOU = 'You';
export const ANSWER = 'Answer';

/** What VoiceOver says for the first words of a message: whose they are, then what they are. */
export const saidBy = (who: string, text: string): string => sayable(`${who}: ${spans(text).map((s) => s.text).join('')}`);
