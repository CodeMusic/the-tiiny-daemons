export type MindConfig = { strength: number, returnHours: number, ruminate: boolean, maxRounds: number, drift: boolean, driftHours: number, driftMost: number };

export const DEFAULT_MIND: MindConfig = { strength: 1, returnHours: 4, ruminate: true, maxRounds: 3, drift: true, driftHours: 6, driftMost: 4 };
