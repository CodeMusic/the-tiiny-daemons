// T-831: the Tiiny's mind is ONE MIND's core (./core.ts); these are its types, and the Tiiny's one setting of its own.
import { DEFAULT_CONFIG, type MindConfig, type Nature } from './core';

export type { Axis, Cause, Mind, MindConfig, MindEvent, Mood, Nature, State, Trait } from './core';

/** A daemon's nature as the game has it: its personality. Its mood at rest the core works out from that. */
export type Base = { p: Nature };

/** The core's numbers, and `strength`: what a scored chat's shifts are multiplied by before they go in (0, talk moves nothing). */
export type TiinyConfig = MindConfig & { strength: number };

export const DEFAULT_MIND: TiinyConfig = { ...DEFAULT_CONFIG, strength: 1 };
