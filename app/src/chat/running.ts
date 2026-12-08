import { chats } from '../store/db';
import { Answers } from './answers';

/** The app's one lot of answers, whichever screens are up. */
export const answers = new Answers(chats);
