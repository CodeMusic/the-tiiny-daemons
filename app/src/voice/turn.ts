// One thing is heard at a time, whatever it is.
let holder: { stop: () => void } | null = null;

/** Stops whatever is playing: this is now. `stop` is called when something else is. What it gives back says whether nothing else has been. */
export function takeTurn(stop: () => void): () => boolean {
  const me = { stop };
  const was = holder;
  holder = me;
  was?.stop();
  return () => holder === me;
}

/** The turn of something that may be played, paused and played again: what it has already, it doesn't take from itself. */
export class Turn {
  #mine: () => boolean = () => false;

  constructor(private readonly stop: () => void) {}

  take(): void {
    if (!this.held()) this.#mine = takeTurn(this.stop);
  }

  held = (): boolean => this.#mine();
}
