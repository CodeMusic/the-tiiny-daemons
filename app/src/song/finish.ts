// What came back from home, looked at before it is kept as a song: a voice alone has its melody put behind it. Silence can be told, and
// so can what isn't a sound. Whether what is heard is singing can't be, if it came with music of its own.
import type { Song } from '../store/chats';
import { backing, bitByBit, looped, making, ownSong, sounding } from './own';

/** It is no song: there is nothing to hear in it, or it can't be read. */
export class NoSong extends Error {
  constructor(readonly how: 'silent' | 'unreadable') {
    super(how);
  }
}

const VOICE_S = 1; // of anything to hear
const SONG_S = 3;

/** What to keep instead of what came; null: just that. `read` is it as a WAV that `backed` takes; null: nothing here can read it. */
export async function finished({ daemon, made, times }: Song, read: (() => Promise<Uint8Array>) | null): Promise<Uint8Array | null> {
  if (!read) {
    if (made === 'voice') throw new NoSong('unreadable'); // with no melody it is not a song
    return null;
  }
  const signal = new AbortController().signal;
  let wav: Uint8Array;
  let heard: number;
  try {
    wav = await read();
    heard = await bitByBit(sounding(wav), signal);
  } catch {
    throw new NoSong('unreadable');
  }
  if (heard < (made === 'voice' ? VOICE_S : SONG_S)) throw new NoSong('silent');
  const song = ownSong({ id: daemon });
  if (made !== 'voice' || !song) return null;
  return bitByBit(backing(wav, looped(await bitByBit(making(song), signal), times)), signal);
}
