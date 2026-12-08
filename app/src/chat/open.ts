// The regular chat, as it was left. Not part of its screen, which is drawn anew whenever the mode is changed and changed back.
import type { Chats } from '../store/chats';

export class OpenChat {
  readonly #chats: Chats;
  readonly #told = new Set<() => void>();
  #id: number | null | undefined; // until it is known

  constructor(chats: Chats) {
    this.#chats = chats;
  }

  /** Busy while something is being sent (commands/run.ts). */
  readonly gate = { busy: false };

  /** The conversation that is open; null is a new one. To begin with, the last spoken in. */
  id = (): number | null => (this.#id === undefined ? (this.#id = this.#chats.threads('regular')[0]?.id ?? null) : this.#id);

  set = (id: number | null): void => {
    this.#id = id;
    for (const tell of [...this.#told]) tell();
  };

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };
}
