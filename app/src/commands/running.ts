import { chats } from '../store/db';
import { media } from '../store/media';
import { Runs } from './runs';

/** The app's one lot of commands being run, whichever screens are up. */
export const runs = new Runs(chats, media);

try {
  runs.tidy();
} catch {
  // it only clears away what nothing uses
}
