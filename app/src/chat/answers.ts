// Answers as they arrive: kept on the phone while they stream, so that whatever ends one (the connection, Stop, the app being
// closed) leaves what came, once. Not part of any screen: an answer goes on while another is looked at.
import { NO_WORDS, whatWentWrong, type AskMind, type Heard, type Turn } from '../minds/ask';
import { CutOff } from '../net/sse';
import type { Chats, Message } from '../store/chats';
import { toSend } from './turns';

/** Who to ask, and how. `onAnswered` is told of a whole answer, once it is kept and shown, and of what it answered. */
export type How = { ask: AskMind, system: string, shortSystem?: string, model: string, thinking?: boolean, onAnswered?: (said: string, answered: string) => void };
/** An answer so far; `id` is the message it will be. */
export type Live = { id: number, text: string, thinking: string, by: string };

type Going = { live: Live, shown: Live, replaces: boolean, unsaved: boolean, stop: AbortController, saving?: Timer, showing?: Timer };
type Timer = ReturnType<typeof setTimeout>;

// DRAFT, both.
const NOT_SAVED = "This iPhone couldn't keep this answer.";
const NOT_READ = "This iPhone couldn't read this conversation.";

export class Answers {
  readonly #chats: Chats;
  readonly #saveMs: number;
  readonly #showMs: number;
  readonly #onAsk: () => void;
  readonly #going = new Map<number, Going>(); // by conversation
  readonly #whys = new Map<number, string>(); // by message
  readonly #told = new Set<() => void>();
  #rounds = 0;

  constructor(chats: Chats, { saveMs = 700, showMs = 80, onAsk = () => {} } = {}) {
    this.#chats = chats;
    this.#saveMs = saveMs;
    this.#showMs = showMs;
    this.#onAsk = onAsk;
  }

  /** Says this in the conversation, and asks for an answer. Nothing, if one is still coming. */
  send(thread: number, words: string, how: How): void {
    if (this.#going.has(thread)) return;
    const id = this.#chats.begin(thread, words);
    this.#ask(thread, id, false, how);
  }

  /** Asks again for the last answer, if it never finished. What had come of it stays until there are words to put there. */
  retry(thread: number, how: How): void {
    const last = this.#chats.messages(thread).at(-1);
    if (this.#going.has(thread) || last?.role !== 'assistant' || last.state !== 'partial') return;
    this.#ask(thread, last.id, !!last.text, how);
  }

  stop(thread: number): void {
    this.#going.get(thread)?.stop.abort();
  }

  /** Keeps everything that has come, now: the app may be about to be closed. */
  save(): void {
    for (const going of this.#going.values()) this.#save(going);
  }

  /** The answer coming in this conversation, if one is. The same object until there is more. */
  live = (thread: number): Live | null => this.#going.get(thread)?.shown ?? null;

  /** Whether an answer is coming, in any conversation. */
  busy = (): boolean => this.#going.size > 0;

  /** Why an answer did not finish, if that was since the app was opened. */
  why = (message: number): string | null => this.#whys.get(message) ?? null;

  /** Changes whenever an answer begins or ends, anywhere. */
  rounds = (): number => this.#rounds;

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };

  #tell(): void {
    for (const tell of [...this.#told]) tell();
  }

  async #ask(thread: number, id: number, replaces: boolean, { ask, system, shortSystem = system, model, thinking, onAnswered }: How): Promise<void> {
    const live: Live = { id, text: '', thinking: '', by: '' };
    const going: Going = { live, shown: live, replaces, unsaved: false, stop: new AbortController() };
    this.#going.set(thread, going);
    this.#whys.delete(id);
    this.#onAsk();
    this.#round();

    const heard = (d: Heard) => {
      if (this.#going.get(thread) !== going) return; // it is over
      const was = going.live;
      const [text, thinking] = d.wasThinking ? ['', was.thinking + was.text] : [was.text, was.thinking];
      going.live = { id, text: text + (d.text ?? ''), thinking: thinking + (d.thinking ?? ''), by: d.by ?? was.by };
      going.unsaved = true;
      going.saving ??= setTimeout(() => this.#save(going), this.#saveMs);
      going.showing ??= setTimeout(() => {
        going.showing = undefined;
        going.shown = going.live;
        this.#tell();
      }, this.#showMs);
    };
    const stopped = new Promise<never>((_, fail) => {
      going.stop.signal.addEventListener('abort', () => fail(new CutOff('stopped')));
    });

    let state: 'whole' | 'partial' = 'partial';
    let why: string | null = null;
    let messages: Turn[] | null = null;
    try {
      messages = toSend(this.#chats.messages(thread).filter((m): m is Message & Pick<Turn, 'role'> => m.id < id && (m.role === 'user' || m.role === 'assistant')));
      const question = { system, shortSystem, messages, model, task: thinking ? 'think' as const : 'quick' as const, thinking };
      const { text, by } = await Promise.race([ask(question, heard, going.stop.signal), stopped]);
      going.live = { ...going.live, text: text.trim() ? text : going.live.text, by };
      if (going.live.text.trim()) state = 'whole';
      else why = NO_WORDS;
    } catch (e) {
      why = messages ? whatWentWrong(e) : NOT_READ;
    }
    going.unsaved = true;
    clearTimeout(going.showing);
    if (!this.#save(going, state)) why = NOT_SAVED;
    this.#going.delete(thread);
    if (why) this.#whys.set(id, why);
    this.#round();
    if (why) return;
    try {
      onAnswered?.(messages!.at(-1)?.content ?? '', going.live.text);
    } catch {
      // the answer is there, whatever was to be made of it
    }
  }

  #round(): void {
    this.#rounds++;
    this.#tell();
  }

  #save(going: Going, state: 'whole' | 'partial' = 'partial'): boolean {
    clearTimeout(going.saving);
    going.saving = undefined;
    const { id, text, thinking, by } = going.live;
    if (!going.unsaved || (going.replaces && !text.trim())) return true;
    try {
      this.#chats.saveMessage(id, { text, thinking, by, state });
      going.unsaved = false;
      return true;
    } catch {
      return false; // tried again with the next words, or at the end
    }
  }
}
