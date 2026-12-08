// What is heard: a file, or words in this iPhone's own voice. A person pressed for it, so it is heard with the ring switch on silent too,
// and whatever else is playing waits. A call, or headphones taken out, ends it (running.ts).
import { createAudioPlayer, setAudioModeAsync, setIsAudioActiveAsync, type AudioStatus } from 'expo-audio';
import * as Speech from 'expo-speech';

import { CutOff } from '../net/sse';
import type { Sound } from './speak';
import { sayable } from './words';

/** The sound is wanted: it is heard with the ring switch on silent, and what else is playing waits. */
export const soundOn = (): Promise<void> => setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'doNotMix' });

/** It isn't any more: what was playing before may go on. */
export const soundOff = (): void => { setIsAudioActiveAsync(false).catch(() => {}); };

const LOAD_MS = 8_000; // it is on this phone: longer, and it can't be played
const NEAR_S = 0.4; // this close to its end, paused is ended

/** `uriOf` says where a file is. */
export const soundOf = (uriOf: (file: string) => string): Sound => ({
  begin: soundOn,
  end: soundOff,

  play: (file, signal, at) => new Promise((ok, fail) => {
    if (signal.aborted) return fail(new CutOff('stopped'));
    const player = createAudioPlayer(uriOf(file), { updateInterval: at ? 40 : 100, keepAudioSessionActive: true });
    let heard = false;
    const over = (wrong?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      listening.remove();
      player.remove();
      if (wrong) fail(wrong);
      else ok();
    };
    const stop = () => {
      player.pause();
      over(new CutOff('stopped'));
    };
    const timer = setTimeout(() => over(new Error('it would not begin')), LOAD_MS);
    const listening = player.addListener('playbackStatusUpdate', (s: AudioStatus) => {
      if (s.didJustFinish) return over();
      if (s.error || s.playbackState === 'failed') return over(heard ? undefined : new Error('it could not be played'));
      if (s.playing && s.currentTime > 0) {
        heard = true;
        clearTimeout(timer);
        at?.(s.currentTime);
      } else if (heard && s.timeControlStatus === 'paused') over(s.currentTime >= s.duration - NEAR_S ? undefined : new CutOff('stopped'));
    });
    signal.addEventListener('abort', stop);
    player.play();
  }),

  say: (text, signal) => new Promise((ok, fail) => {
    if (signal.aborted) return fail(new CutOff('stopped'));
    const over = () => signal.removeEventListener('abort', stop);
    const stop = () => {
      over();
      Speech.stop().catch(() => {});
      fail(new CutOff('stopped'));
    };
    signal.addEventListener('abort', stop);
    Speech.speak(sayable(text), {
      onDone: () => { over(); ok(); },
      onStopped: () => { over(); fail(new CutOff('stopped')); },
      onError: () => { over(); fail(new Error('it could not be said')); },
    });
  }),
});
