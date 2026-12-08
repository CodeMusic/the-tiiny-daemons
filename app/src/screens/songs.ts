import { createContext } from 'react';

import type { Song } from '../store/chats';

/** Has a song made again, from its words; null where there are none to make. */
export const SongsHere = createContext<((song: Song) => void) | null>(null);
