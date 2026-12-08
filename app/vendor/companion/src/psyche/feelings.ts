// STAND-IN, written by tools/copy_daemons.py from daemons-companion's server/src/psyche/feelings.ts -- only the lines the copied files use,
// so the rest of that file's imports stay in the companion. Never edit it; run the tool.
export const AXES = ["glad", "mad", "sad", "calm", "restless"] as const;
export type Axis = (typeof AXES)[number];
export type Push = Partial<Record<Axis, number>>;
export type Cause = { kind: string; at: string; axis: Axis; now: number };
export type Feelings = Record<Axis, number> & { strongest: Cause | null };
