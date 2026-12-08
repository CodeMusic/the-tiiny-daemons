// A song asked for in the box: asked about like any command, then settled on, before anything is kept or made.
import { fits } from '../commands/match';
import { forSong, onPhone, type Choice, type Command, type Typed } from '../commands/run';

/** Begins a song in this conversation, asked for in these words. */
export type BeginSong = (thread: number, words: string) => void;
/** Settles on a song: what begins it, or null if it is thought better of. `asked` null: a person is asked what it is to be of. */
export type SettleSong = (asked: { text: string } | null) => Promise<BeginSong | null>;

/** For one Send: how to ask about its command, and then what begins the song, if one was settled on. */
export function songAsk(askFirst: (command: Command, said: Typed) => Promise<Choice>, settle?: SettleSong) {
  let settled: BeginSong | null = null;
  return {
    ask: async (command: Command, said: Typed): Promise<Choice> => {
      const choice = await askFirst(command, said);
      if (choice !== 'run' || !forSong(command)) return choice;
      // Whole, for the phone's own: its lyrics may be in it. The words for one of home's are the owner's own, and no part of a song.
      const text = onPhone(command) ? said : fits(command, said);
      settled = await settle?.(text ? { text } : null) ?? null;
      return settled ? 'run' : 'cancel';
    },
    begin: (): BeginSong | null => settled,
  };
}
