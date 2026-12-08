// Which of the Tiiny's models speaks, and whether it can yet.
import type { Model } from '../net/gateway';
import type { Settings } from '../store/settings';
import { stateIn, stateOf, type State } from '../tiiny/models';

/** Makes a voice from a description of it. */
export const VOICE_MODEL = 'Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign';

export type VoiceState = 'missing' | 'unloaded' | 'ready';
type Chosen = Pick<Settings, 'models'>;

/** The one chosen in Settings, if the Tiiny has it; else one that makes voices; else the one to download. */
export function voiceIn(models: Model[], { models: { voice } }: Chosen): { id: string, state: State } {
  const has = (id: string) => !['absent', 'failed', 'coming'].includes(stateIn(models, id));
  const able = models.filter((m) => /voice-?design/i.test(m.id));
  const id = voice && has(voice) ? voice : (able.find((m) => stateOf(m) === 'loaded') ?? able.find((m) => has(m.id)))?.id ?? VOICE_MODEL;
  return { id, state: stateIn(models, id) };
}

export function voiceState(models: Model[], settings: Chosen): VoiceState {
  const { state } = voiceIn(models, settings);
  if (state === 'loaded') return 'ready';
  return state === 'here' || state === 'loading' || state === 'leaving' ? 'unloaded' : 'missing';
}
