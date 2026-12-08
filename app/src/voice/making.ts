// Voices being made, for whoever looks: the screen that asked for one may be closed and opened again before it comes.
export class Making {
  readonly #busy = new Set<number>(); // daemons
  readonly #ended = new Map<number, number>();
  readonly #told = new Set<() => void>();

  busy = (daemon: number): boolean => this.#busy.has(daemon);

  /** How many have ended, one way or another. */
  ended = (daemon: number): number => this.#ended.get(daemon) ?? 0;

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };

  /** Nothing, if one is being made for it already. */
  async make(daemon: number, work: () => Promise<void>): Promise<void> {
    if (this.#busy.has(daemon)) return;
    this.#busy.add(daemon);
    this.#tell();
    try {
      await work();
    } finally {
      this.#busy.delete(daemon);
      this.#ended.set(daemon, this.ended(daemon) + 1);
      this.#tell();
    }
  }

  #tell(): void {
    for (const tell of [...this.#told]) tell();
  }
}

/** The app's. */
export const making = new Making();
