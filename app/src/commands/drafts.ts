// What is typed and not yet sent, in each conversation, until the app is closed. Only the box that a person types in (screens/Composer.tsx)
// may use this: what it sends is always what a person typed.
import { left, type Typed } from './run';

export class Drafts {
  readonly #words = new Map<string, string>(); // by place: a name for a conversation
  readonly #told = new Set<() => void>();

  get = (place: string): string => this.#words.get(place) ?? '';

  set(place: string, words: string): void {
    if (words) this.#words.set(place, words);
    else this.#words.delete(place);
    for (const tell of [...this.#told]) tell();
  }

  /** These went, from this place. Whatever was typed after them stays, or goes to `now`, where a conversation just begun is. */
  sent(place: string, words: Typed, now: string): void {
    const rest = left(this.get(place), words);
    if (now !== place) this.set(place, '');
    if (rest || now === place) this.set(now, rest);
  }

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };
}
