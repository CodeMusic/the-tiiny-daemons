import { useEffect, useMemo } from 'react';

import { hush } from '../voice/running';
import { soundOff, soundOn } from '../voice/sound';
import { Turn } from '../voice/turn';

/** The turn of something in a bubble, which is played and paused there: one thing is heard at a time, whatever it is. */
export function useTurn(player: { pause(): void }) {
  const turn = useMemo(() => {
    const turn = new Turn(() => quiet(player));
    return {
      /** It is to be heard now. */
      take: async () => {
        hush(); // not only what is heard, but what is being made to be
        turn.take();
        await soundOn().catch(() => {}); // it was asked for
      },
      /** It isn't being heard any more, unless something else is. */
      done: () => { if (turn.held()) soundOff(); },
    };
  }, [player]);
  useEffect(() => () => turn.done(), [turn]);
  return turn;
}

/** Pauses it, unless it has gone already. */
function quiet(player: { pause(): void }): void {
  try {
    player.pause();
  } catch {
    // a player ends with its bubble
  }
}
