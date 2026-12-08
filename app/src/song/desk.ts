// Where a song is settled on: its words are written, shown, changed if a person likes, and said yes to. Nothing is made here, and nothing
// is made until then.
import type { Plan } from './full';

/** What there is to show. about: what is it to be of? wrong: no words came. `wrong`, with words, is what is wrong with them. */
export type Stage = { is: 'about' | 'writing' | 'wrong' } | { is: 'words', plan: Plan, wrong: string | null };

/** What was asked for, and that without what asks; or words it had before. Null: to be asked. */
type Asked = { text: string, given: string } | { plan: Plan } | null;

const AGAIN = 'Try that song again.'; // DRAFT

type How = { write(text: string, given: string, signal: AbortSignal): Promise<Plan | null>, check(plan: Plan): string | null };

export class Desk {
  /** As of now: set by whoever shows it. */
  how: How | null = null;
  readonly #told = new Set<() => void>();
  #now: Stage | null = null;
  #over: ((plan: Plan | null) => void) | null = null;
  #asked = { text: '', given: '' };
  #stop = new AbortController();

  now = (): Stage | null => this.#now;

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };

  /** What was asked for. */
  asked = (): string => this.#asked.text;

  /** The song settled on; null: none was. */
  open(asked: Asked): Promise<Plan | null> {
    if (this.#over) return Promise.resolve(null);
    const settled = new Promise<Plan | null>((ok) => { this.#over = ok; });
    if (!asked) this.#show({ is: 'about' });
    else if ('plan' in asked) {
      this.#asked = { text: AGAIN, given: '' };
      this.#show({ is: 'words', plan: asked.plan, wrong: null });
    }
    else this.#write(asked.text, asked.given);
    return settled;
  }

  /** It is to be of this. DRAFT words, shown as what the person said. */
  about(what: string): void {
    if (this.#now?.is !== 'about') return;
    const given = what.trim();
    this.#write(!given ? 'Sing me a song.' : given.includes('\n') ? `Sing this:\n${given}` : `Sing me a song about ${given}`, given);
  }

  /** Its words are asked for again. */
  again(): void {
    if (this.#now?.is === 'wrong') this.#write(this.#asked.text, this.#asked.given);
  }

  /** The person will write them. */
  mine(): void {
    if (this.#now?.is === 'wrong') this.#show({ is: 'words', plan: { title: '', style: '', lyrics: '' }, wrong: null });
  }

  edit(part: Partial<Plan>): void {
    if (this.#now?.is === 'words') this.#show({ is: 'words', plan: { ...this.#now.plan, ...part }, wrong: null });
  }

  yes(): void {
    if (this.#now?.is !== 'words') return;
    const { plan } = this.#now;
    const wrong = this.how?.check(plan) ?? null;
    if (wrong) this.#show({ is: 'words', plan, wrong });
    else this.#end(plan);
  }

  no(): void {
    this.#end(null);
  }

  async #write(text: string, given: string): Promise<void> {
    this.#asked = { text, given };
    const stop = this.#stop = new AbortController();
    this.#show({ is: 'writing' });
    let plan: Plan | null = null;
    try {
      plan = await this.how?.write(text, given, stop.signal) ?? null;
    } catch {
      // no words came
    }
    if (!stop.signal.aborted) this.#show(plan ? { is: 'words', plan, wrong: null } : { is: 'wrong' });
  }

  #end(plan: Plan | null): void {
    const over = this.#over;
    if (!over) return;
    this.#over = null;
    this.#stop.abort();
    this.#show(null);
    over(plan);
  }

  #show(stage: Stage | null): void {
    this.#now = stage;
    for (const tell of [...this.#told]) tell();
  }
}
