/** The five OCEAN traits, each -10..10. A is agreeableness. */
export type Trait = 'O' | 'C' | 'E' | 'A' | 'N';

/** The eight moods, each -10..10. */
export type Axis = 'glad' | 'mad' | 'sad' | 'afraid' | 'companionship' | 'belonging' | 'engagement' | 'excitement';

/** A daemon's nature: its personality and its mood when nothing is moving it. */
export type Base = { p: Record<Trait, number>, m: Record<Axis, number> };

/**
 * A daemon's mind, everything in plain numbers so it can be kept as JSON. Times are milliseconds.
 * - `m[axis]` is the value at time `at`; it fades in a straight line to the base from there (or holds, in a thought).
 * - `thought` is the one thing it is stuck on: its axis holds for `rounds` times the return time from `since`.
 * - `extreme` is time spent at 8 or beyond (sign 1 or -1), the last three days of it, for drift.
 * - `drifted[trait]` is when that trait last drifted.
 * - `seen` is when settle last looked.
 */
export type Mind = {
  base: Base;
  p: Record<Trait, number>;
  m: Record<Axis, { v: number, at: number }>;
  thought: { axis: Axis, why: string, rounds: number, since: number } | null;
  extreme: { axis: Axis, sign: 1 | -1, from: number, to: number }[];
  drifted: Partial<Record<Trait, number>>;
  seen: number;
};

export type MindConfig = { strength: number, returnHours: number, ruminate: boolean, maxRounds: number, drift: boolean, driftHours: number, driftMost: number,
  /** What counts as an extreme, within how many days the driftHours of it must come, and how many days between a trait's points. */
  driftAt: number, driftDays: number, driftEvery: number };

export const DEFAULT_MIND: MindConfig = { strength: 1, returnHours: 4, ruminate: true, maxRounds: 3, drift: true, driftHours: 6, driftMost: 4, driftAt: 8, driftDays: 3, driftEvery: 1 };
