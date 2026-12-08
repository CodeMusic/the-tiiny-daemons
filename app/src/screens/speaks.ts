import { createContext } from 'react';

/** An answer to be said aloud. `home`: what is said must not leave home. */
export type Speakable = { id: number, text: string, home: boolean };

/** Speaks an answer; or, if it is being spoken, stops. Null where there is no speaking. */
export const SpeaksHere = createContext<((answer: Speakable) => void) | null>(null);
