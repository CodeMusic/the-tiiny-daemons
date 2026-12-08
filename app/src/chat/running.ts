import { AppState } from 'react-native';

import { chats } from '../store/db';
import { Answers } from './answers';

/** The app's one lot of answers, whichever screens are up. */
export const answers = new Answers(chats);

// On leaving the app, which iOS may then end without a word.
AppState.addEventListener('change', (state) => { if (state !== 'active') answers.save(); });
