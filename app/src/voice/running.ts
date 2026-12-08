import { Asset } from 'expo-asset';
import { AppState } from 'react-native';

import { SUNG } from '../../data/sung';
import soundCut from '../../modules/sound-cut';
import soundRead from '../../modules/sound-read';
import type { Daemon } from '../daemons/catalog';
import { RATE } from '../song/own';
import { Singer } from '../song/sing';
import { clips, voices } from '../store/db';
import { clipUri, songFiles, songUri } from '../store/media';
import { soundOf } from './sound';
import { Speaker } from './speak';

/** The app's one voice, whichever screens are up. */
export const speaker = new Speaker({ clips, voices, sound: soundOf(clipUri) });

/** And its one singer. */
export const singer = new Singer({ files: songFiles, sound: soundOf(songUri), voice: sungVoice });

/** Stops either. */
export function hush(): void {
  speaker.stop();
  singer.stop();
}

/** This daemon sings its own song; or, if it is singing, stops. */
export function playOwn(daemon: Daemon): void {
  const stop = singer.doing(daemon.id) !== null;
  hush(); // not only what is heard, but what is being made to be
  if (!stop) void singer.sing(daemon);
}

/** A sung voice that came with the app (tools/render_sung.py). */
async function sungVoice({ id }: Daemon): Promise<Uint8Array | null> {
  if (!SUNG[id] || !soundRead) return null;
  const { localUri } = await Asset.fromModule(SUNG[id]).downloadAsync(); // already here, but when the app is being worked on
  return localUri ? soundRead.wav(localUri, RATE) : null;
}

// Not `inactive`, which is only a call or the control centre passing over the app.
AppState.addEventListener('change', (state) => { if (state === 'background') hush(); });

// Expo stops its own players for these, and not the iPhone's voice, nor the next piece of something long.
soundCut?.addListener('cut', hush);

try {
  clips.tidy();
} catch {
  // it only clears away what nothing uses
}
