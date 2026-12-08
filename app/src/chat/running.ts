import { AppState } from 'react-native';

import { chats } from '../store/db';
import { hush } from '../voice/running';
import { Answers } from './answers';
import { OpenChat } from './open';

/** The app's one lot of answers, whichever screens are up. Asking for one, or for one again, ends whatever is being spoken or sung. */
export const answers = new Answers(chats, { onAsk: hush });

/** The regular chat, as it was left. */
export const regular = new OpenChat(chats);

// On leaving the app, which iOS may then end without a word.
AppState.addEventListener('change', (state) => { if (state !== 'active') answers.save(); });
