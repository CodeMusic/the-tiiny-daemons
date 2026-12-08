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
