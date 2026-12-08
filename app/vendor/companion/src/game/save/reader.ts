// STAND-IN, written by tools/copy_daemons.py from daemons-companion's server/src/game/save/reader.ts -- only the lines the copied files use,
// so the rest of that file's imports stay in the companion. Never edit it; run the tool.
export const shinyOf = (personality: number, otId: number): boolean =>
  (((otId >>> 16) ^ (otId & 0xffff) ^ (personality >>> 16) ^ (personality & 0xffff)) >>> 0) < 8;
