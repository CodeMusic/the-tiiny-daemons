import { AppState } from 'react-native';

import soundCut from '../../modules/sound-cut';
import { clips, voices } from '../store/db';
import { sound } from './sound';
import { Speaker } from './speak';

/** The app's one voice, whichever screens are up. */
export const speaker = new Speaker({ clips, voices, sound });

// Not `inactive`, which is only a call or the control centre passing over the app.
AppState.addEventListener('change', (state) => { if (state === 'background') speaker.stop(); });

// Expo stops its own players for these, and not the iPhone's voice, nor the next piece of something long.
soundCut?.addListener('cut', () => speaker.stop());

try {
  clips.tidy();
} catch {
  // it only clears away what nothing uses
}
