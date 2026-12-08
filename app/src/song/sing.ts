// A daemon sings its own song, with its words told in time. Nothing is asked of anybody: it works with no connection.
import type { SongPart } from '../../vendor/companion/src/damagotchi/ownsong';
import type { Files } from '../commands/runs';
import type { Daemon } from '../daemons/catalog';
import { CutOff, within } from '../net/sse';
import type { Sound } from '../voice/speak';
import { takeTurn } from '../voice/turn';
import { backing, bitByBit, making, ownSong, wordAt } from './own';

export type Doing = 'making' | 'singing';

type Going = { daemon: number, doing: Doing, word: number, stop: AbortController };
type Deps = {
  /** A folder of its own. */
  files: Files;
  sound: Sound;
  /** Its sung voice alone, as a WAV that `backed` takes; null: it has none yet. */
  voice: (daemon: Daemon) => Promise<Uint8Array | null>;
  /** How long that is waited for. */
  voiceMs?: number;
};

const KEPT = 6; // songs, until the app is next opened: a megabyte each, at most
const VOICE_MS = 5_000; // it is on this phone

export class Singer {
  readonly #deps: Deps;
  readonly #kept = new Set<number>(); // daemons, the longest unheard first
  readonly #told = new Set<() => void>();
  #going: Going | null = null;
  #failed: number | null = null;

  constructor(deps: Deps) {
    this.#deps = deps;
    try {
      for (const name of deps.files.names()) deps.files.remove(name); // an update may have changed a song, or sung it
    } catch {
      // it is only room
    }
  }

  /** Sings, and stops whatever else is heard. Over when it has been sung or stopped; never throws. */
  async sing(daemon: Daemon): Promise<void> {
    this.stop();
    const { sound } = this.#deps;
    const going: Going = { daemon: daemon.id, doing: 'making', word: -1, stop: new AbortController() };
    const { signal } = going.stop;
    const mine = takeTurn(() => this.#end(going));
    this.#going = going;
    this.#tell();
    try {
      const song = ownSong(daemon);
      if (!song) throw new Error('it has no song');
      const file = await this.#file(daemon, song, signal);
      await sound.begin().catch(() => {});
      if (signal.aborted) throw new CutOff('stopped');
      going.doing = 'singing';
      this.#tell();
      await sound.play(file, signal, (seconds) => this.#at(going, wordAt(song, seconds)));
    } catch (e) {
      if (!signal.aborted && !(e instanceof CutOff && e.kind === 'stopped')) {
        this.#forget(daemon.id);
        this.#failed = daemon.id;
      }
    }
    this.#end(going);
    if (!this.#kept.has(daemon.id) && this.#going?.daemon !== daemon.id) this.#forget(daemon.id); // it was for this once
    if (mine() && !this.#going) sound.end(); // though it never began: it may have been taken from something that did
  }

  /** Stops; and no more is said of one that couldn't be played. */
  stop(): void {
    const failed = this.#failed !== null;
    this.#failed = null;
    if (this.#going) this.#end(this.#going);
    else if (failed) this.#tell();
  }

  doing = (daemon: number): Doing | null => (this.#going?.daemon === daemon ? this.#going.doing : null);

  /** Which of its words it is singing: a place in its song's `sung`, or -1. */
  word = (daemon: number): number => (this.#going?.daemon === daemon ? this.#going.word : -1);

  /** Whether its song couldn't be played, the last time. */
  failed = (daemon: number): boolean => this.#failed === daemon;

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };

  async #file(daemon: Daemon, song: SongPart, signal: AbortSignal): Promise<string> {
    const { files, voice, voiceMs = VOICE_MS } = this.#deps;
    const file = `${daemon.id}.wav`;
    if (!this.#kept.delete(daemon.id)) {
      const melody = await bitByBit(making(song), signal);
      let came = true;
      const sung = await within(() => voice(daemon), voiceMs, signal).catch(() => {
        came = false; // it may the next time, so what is made without it isn't kept
        return null;
      });
      const both = sung && await bitByBit(backing(sung, melody), signal).catch(() => null); // one that can't be read is none
      if (signal.aborted) throw new CutOff('stopped');
      const handle = files.make(file);
      try {
        handle.write(both ?? melody);
      } finally {
        handle.close();
      }
      if (!came) return file;
    }
    this.#kept.add(daemon.id);
    for (const id of [...this.#kept].slice(0, -KEPT)) this.#forget(id);
    return file;
  }

  #forget(daemon: number): void {
    this.#kept.delete(daemon);
    this.#deps.files.remove(`${daemon}.wav`);
  }

  #at(going: Going, word: number): void {
    if (this.#going !== going || word === going.word) return;
    going.word = word;
    this.#tell();
  }

  #end(going: Going): void {
    going.stop.abort();
    if (this.#going !== going) return;
    this.#going = null;
    this.#tell();
  }

  #tell(): void {
    for (const tell of [...this.#told]) tell();
  }
}
