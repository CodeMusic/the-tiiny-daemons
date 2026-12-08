// What at home could make a song now. Nothing is loaded to find out.
import type { Gateway, Model } from '../net/gateway';
import { within } from '../net/sse';
import type { Settings } from '../store/settings';
import { stateIn } from '../tiiny/models';
import type { What } from '../voice/steps';
import type { Makers } from './full';

/** The gateway asks the Tiiny for no other (gateway/tiinygate/songs.py). */
export const MUSIC_MODEL = 'ACE-Step/AceStep-XL-Turbo';

/** Getting the Tiiny ready to make songs. DRAFT words. */
export const MUSIC_STEPS: What = {
  name: 'music',
  find: (models: Model[]) => ({ id: MUSIC_MODEL, state: stateIn(models, MUSIC_MODEL) }),
  chosen: () => MUSIC_MODEL,
  stopped: 'The song maker stopped downloading before it had finished.',
  slow: "Your Tiiny hasn't said that the song maker is loaded yet. Try again in a while.",
};

const ASK_MS = 6_000;

/** What can, where the words may go. */
export async function makersAt(home: Pick<Gateway, 'status' | 'models'>, away: Settings['away']): Promise<Makers> {
  const [minds, models] = await Promise.all([
    within(async () => (await home.status()).minds ?? [], ASK_MS).catch(() => []),
    within(() => home.models(), ASK_MS).catch((): Model[] => []),
  ]);
  const able = minds.filter((m) => m.music && m.ok && (away.world || (away.home && !m.leavesHome)));
  return { door: able.some((m) => m.sings), other: able.some((m) => !m.sings) || stateIn(models, MUSIC_MODEL) === 'loaded' };
}
