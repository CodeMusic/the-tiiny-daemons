// The daemons that can be talked with: all 399, in the game's own order (tools/copy_daemons.py).
import rows from '../../data/daemons.json';
import type { Base } from '../mind/types';

export type Palette = { bg: string, card: string, text: string, mine: string, mineText: string, theirs: string, theirsText: string, accent: string };
/** `id` is its number in the game, which stays its own. `name` is as the game letters it. */
export type Daemon = { id: number, name: string, types: string[], category: string, entry: string, said: string, palette: { light: Palette, dark: Palette }, base: Base };

export const DAEMONS: readonly Daemon[] = rows;
export const TYPES: readonly string[] = [...new Set(DAEMONS.flatMap((d) => d.types))].sort();

const byId = new Map(DAEMONS.map((d) => [d.id, d]));
export const daemonOf = (id: number): Daemon | null => byId.get(id) ?? null;

/** Those with this in their names, and this for either of their types; null is any. */
export function search(words: string, type: string | null): Daemon[] {
  const want = words.trim().toUpperCase();
  return DAEMONS.filter((d) => d.name.includes(want) && (type === null || d.types.includes(type)));
}
