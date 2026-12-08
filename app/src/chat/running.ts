import { AppState } from 'react-native';

import { chats } from '../store/db';
import { Answers } from './answers';
import { OpenChat } from './open';

/** The app's one lot of answers, whichever screens are up. */
export const answers = new Answers(chats);

/** The regular chat, as it was left. */
export const regular = new OpenChat(chats);

// On leaving the app, which iOS may then end without a word.
AppState.addEventListener('change', (state) => { if (state !== 'active') answers.save(); });
