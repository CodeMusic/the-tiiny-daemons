// What at home could make a song now. Nothing is loaded to find out.
import type { Gateway, Model } from '../net/gateway';
import { within } from '../net/sse';
import type { Settings } from '../store/settings';
import { stateIn, type State } from '../tiiny/models';
import type { What } from '../voice/steps';
import type { Makers } from './full';

/** The Tiiny's, if another isn't chosen in Settings. */
export const MUSIC_MODEL = 'ACE-Step/AceStep-XL-Turbo';

/** The music model to use: the one chosen, if the Tiiny has it. */
function musicIn(models: Model[], { models: { music } }: Pick<Settings, 'models'>): { id: string, state: State } {
  const id = music && stateIn(models, music) !== 'absent' ? music : MUSIC_MODEL;
  return { id, state: stateIn(models, id) };
}

/** Getting the Tiiny ready to make songs. DRAFT words. */
export const MUSIC_STEPS: What = {
  name: 'music',
  find: musicIn,
  chosen: (using) => using.models.music || MUSIC_MODEL,
  stopped: 'The song maker stopped downloading before it had finished.',
  slow: "Your Tiiny hasn't said that the song maker is loaded yet. Try again in a while.",
};

const ASK_MS = 6_000;

/** What can, where the words may go; and the Tiiny's music model. */
export async function makersAt(home: Pick<Gateway, 'status' | 'models'>, settings: Pick<Settings, 'away' | 'models'>): Promise<Makers & { model: string }> {
  const [minds, models] = await Promise.all([
    within(async () => (await home.status()).minds ?? [], ASK_MS).catch(() => []),
    within(() => home.models(), ASK_MS).catch((): Model[] => []),
  ]);
  const { away } = settings;
  const { id, state } = musicIn(models, settings);
  const able = minds.filter((m) => m.music && m.ok && (away.world || (away.home && !m.leavesHome)));
  return { door: able.some((m) => m.sings), other: able.some((m) => !m.sings) || state === 'loaded', model: id };
}
