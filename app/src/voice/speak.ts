// Speaking an answer aloud: a piece at a time, the next being made while one plays. What the Tiiny spoke is kept, and replayed without
// asking again. Where it can't, this iPhone's own voice says what is left, and that is said to be so.
import type { Daemon } from '../daemons/catalog';
import { whatWentWrong } from '../minds/ask';
import { GatewayError } from '../net/gateway';
import { CutOff, within } from '../net/sse';
import type { AskVoice } from './ask';
import type { Clips } from './clips';
import { PLAIN_VOICE, type Voices } from './recipe';
import { takeTurn } from './turn';
import { piecesOf, sayable } from './words';

/** The phone's own sound (sound.ts). play and say are over when it has been heard or the signal comes; they fail if none of it was heard. `at` is told how far in it is. */
export type Sound = {
  begin(): Promise<void>;
  play(file: string, signal: AbortSignal, at?: (seconds: number) => void): Promise<void>;
  say(text: string, signal: AbortSignal): Promise<void>;
  end(): void;
};

export type How = {
  ask: AskVoice;
  /** The voice model chosen in Settings, or "". */
  voice: string;
  /** Whether this iPhone's own voice may be used. */
  phone: boolean;
  /** Sees that the voice is ready, asking the person if it isn't. The model to ask for it; null: not now. The signal: speaking is no longer wanted. */
  ready: (signal: AbortSignal) => Promise<string | null>;
};

export type Doing = 'making' | 'speaking';

type Going = { message: number, doing: Doing, stop: AbortController };
type Clip = { file: string, by: string, once: boolean };

// DRAFT, all of them.
const PHONE = "Spoken in this iPhone's own voice, because your Tiiny couldn't.";
const NOTHING = 'There is nothing here to say aloud.';
const COULD_NOT = "This couldn't be spoken.";

const FOREVER = 0x7fffffff;

/** The longest that this iPhone's voice could take over it, in ms. Something may silence it and never say so. */
const longest = (words: string): number => 10_000 + words.length * 400;

/** Whether it was stopped, by the person or by something else taking the sound, and didn't fail. */
const stopped = (e: unknown, signal: AbortSignal): boolean => signal.aborted || (e instanceof CutOff && e.kind === 'stopped');

function unlessStopped(signal: AbortSignal): void {
  if (signal.aborted) throw new CutOff('stopped');
}

export class Speaker {
  readonly #clips: Clips;
  readonly #voices: Voices;
  readonly #sound: Sound;
  readonly #notes = new Map<number, string>(); // by message
  readonly #told = new Set<() => void>();
  #going: Going | null = null;
  #mine: () => boolean = () => false; // whether it was the last to begin a sound, and hasn't let go of it

  constructor({ clips, voices, sound }: { clips: Clips, voices: Voices, sound: Sound }) {
    this.#clips = clips;
    this.#voices = voices;
    this.#sound = sound;
  }

  /** Says this, and stops saying anything else. Over when it has been said or stopped; never throws. */
  async speak(message: { id: number, text: string }, daemon: Daemon | null, how: How): Promise<void> {
    this.stop();
    const going: Going = { message: message.id, doing: 'making', stop: new AbortController() };
    this.#going = going;
    this.#notes.delete(message.id);
    this.#tell();
    const passing: string[] = [];
    const begin = async () => {
      this.#mine = takeTurn(() => this.#end(going));
      await this.#sound.begin().catch(() => {});
    };
    try {
      await this.#say(message, daemon, how, going, begin, passing);
    } catch (e) {
      if (!stopped(e, going.stop.signal)) this.#note(going, e instanceof GatewayError ? `${COULD_NOT} ${whatWentWrong(e)}` : COULD_NOT);
    }
    this.#end(going);
    for (const file of passing) this.#clips.done(file);
    if (this.#going || !this.#mine()) return; // it is wanted yet, if only to be asked about; or it is something else's
    this.#mine = () => false;
    this.#sound.end();
  }

  stop(): void {
    if (this.#going) this.#end(this.#going);
  }

  /** What is being done about this message. */
  doing = (message: number): Doing | null => (this.#going?.message === message ? this.#going.doing : null);

  /** What there is to say of how it was spoken, if it was since the app was opened. */
  note = (message: number): string | null => this.#notes.get(message) ?? null;

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };

  async #say({ id, text }: { id: number, text: string }, daemon: Daemon | null, how: How, going: Going, begin: () => Promise<void>, passing: string[]): Promise<void> {
    const { signal } = going.stop;
    const pieces = piecesOf(text);
    if (!pieces.length) return this.#note(going, NOTHING);
    const recipe = sayable(daemon ? this.#voices.recipe(daemon) : PLAIN_VOICE);
    const keyOf = (i: number) => `${how.voice}\n${recipe}\n${pieces[i]}`;

    let model = '';
    if (pieces.some((_, i) => !this.#clips.find(id, i, keyOf(i)))) {
      const ready = await within(() => how.ready(signal), FOREVER, signal);
      if (ready === null) return;
      model = ready;
    }
    await begin();

    const get = async (i: number): Promise<Clip> => {
      const kept = this.#clips.find(id, i, keyOf(i));
      if (kept) return { file: kept, by: 'tiiny', once: false };
      const { audio, ext, by } = await how.ask(pieces[i], recipe, model, signal);
      unlessStopped(signal);
      if (by === 'tiiny') return { file: this.#clips.save(id, i, keyOf(i), ext, audio), by, once: false };
      const file = this.#clips.once(ext, audio); // a stand-in's, so not for next time
      passing.push(file);
      return { file, by, once: true };
    };

    let next = get(0);
    for (let i = 0; i < pieces.length; i++) {
      try {
        const clip = await next;
        unlessStopped(signal);
        if (i + 1 < pieces.length) {
          next = get(i + 1);
          next.catch(() => {}); // told of when its turn comes
        }
        this.#speaking(going);
        if (clip.by !== 'tiiny') this.#note(going, `Spoken by ${clip.by}, not your Tiiny.`);
        await this.#sound.play(clip.file, signal).catch((e) => {
          if (!clip.once && !stopped(e, signal)) this.#clips.drop(id, i);
          throw e;
        });
        unlessStopped(signal);
      } catch (e) {
        if (stopped(e, signal) || !how.phone || (e instanceof GatewayError && e.status === 401)) throw e;
        return this.#phone(pieces.slice(i), going);
      }
    }
  }

  async #phone(pieces: string[], going: Going): Promise<void> {
    const { signal } = going.stop;
    this.#speaking(going);
    this.#note(going, PHONE);
    for (const piece of pieces) {
      const said = sayable(piece);
      await within(() => this.#sound.say(said, signal), longest(said), signal).catch((e) => {
        throw e instanceof CutOff ? new CutOff('stopped') : e;
      });
      unlessStopped(signal);
    }
  }

  #speaking(going: Going): void {
    if (going.doing === 'speaking') return;
    going.doing = 'speaking';
    this.#tell();
  }

  #note(going: Going, words: string): void {
    if (this.#going !== going) return;
    this.#notes.set(going.message, words);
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
