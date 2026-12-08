// A song asked for in the box: asked about like any command, then settled on, before anything is kept or made.
import { SONG_COMMAND, type Choice, type Command, type Typed } from '../commands/run';

/** Begins a song in this conversation, asked for in these words. */
export type BeginSong = (thread: number, words: string) => void;
/** Settles on a song: what begins it, or null if it is thought better of. What was asked for is passed whole: its lyrics may be in it. */
export type SettleSong = (asked: { text: string }) => Promise<BeginSong | null>;

/** For one Send: how to ask about its command, and then what begins the song, if one was settled on. */
export function songAsk(askFirst: (command: Command, said: Typed) => Promise<Choice>, settle?: SettleSong) {
  let settled: BeginSong | null = null;
  return {
    ask: async (command: Command, said: Typed): Promise<Choice> => {
      const choice = await askFirst(command, said);
      if (choice !== 'run' || command.id !== SONG_COMMAND.id) return choice;
      settled = await settle?.({ text: said }) ?? null;
      return settled ? 'run' : 'cancel';
    },
    begin: (): BeginSong | null => settled,
  };
}
