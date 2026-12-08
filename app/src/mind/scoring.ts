// When an exchange is scored: one at a time, each begun only when no answer is being waited for, so that a person's words come first.

/** The app's answers (chat/answers.ts): whether any is coming, and to be told when that may have changed. */
type Answering = { busy(): boolean, subscribe(tell: () => void): () => void };

export class Scoring {
  readonly #answering: Answering;
  #last: Promise<void> = Promise.resolve();

  constructor(answering: Answering) {
    this.#answering = answering;
  }

  /** Does this when its turn comes. Never throws. */
  add(work: () => Promise<void>): Promise<void> {
    const before = this.#last;
    const turn = async () => {
      await before;
      while (this.#answering.busy()) await this.#quiet();
      await work(); // begun with nothing between
    };
    return this.#last = turn().catch(() => {});
  }

  #quiet(): Promise<void> {
    return new Promise((ok) => {
      const off = this.#answering.subscribe(() => {
        if (this.#answering.busy()) return;
        off();
        ok();
      });
    });
  }
}
