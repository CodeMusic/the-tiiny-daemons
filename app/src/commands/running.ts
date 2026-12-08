import soundRead from '../../modules/sound-read';
import { finished } from '../song/finish';
import { RATE } from '../song/own';
import { chats } from '../store/db';
import { media, mediaUri } from '../store/media';
import { Runs } from './runs';

/** The app's one lot of commands being run, whichever screens are up. */
export const runs = new Runs(chats, media, {
  finish: (song, file) => {
    const read = soundRead;
    return finished(song, read && (() => read.wav(mediaUri(file), RATE)));
  },
});

try {
  runs.tidy();
} catch {
  // it only clears away what nothing uses
}
