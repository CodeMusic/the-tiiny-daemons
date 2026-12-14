// STAND-IN, written by tools/copy_daemons.py from daemons-companion's server/src/psyche/dreamsigns.ts -- only the lines the copied files use,
// so the rest of that file's imports stay in the companion. Never edit it; run the tool.
import type { Sign } from "./signs.js";
export type DreamSign = Sign & { glyph: string; ink?: string };
export type DreamSigns = { signs: DreamSign[]; thread: string; books: string[]; by: "thinker" | "lexicon"; at: string };
