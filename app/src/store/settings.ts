import { DEFAULT_MIND, type TiinyConfig } from '../mind/types';
import type { PhoneKind } from '../net/gateway';

/** Everything kept about this phone but its key, which is in the keychain only (store/key.ts). "" is not chosen yet. */
export type Settings = {
  url: string;
  kind: PhoneKind | null;
  daemons: boolean;
  /** The number of the daemon being talked with; 0 is none yet. */
  daemon: number;
  models: { large: string, quick: string, voice: string, music: string };
  instructions: string;
  profile: { name: string, picture: string, about: string };
  away: { home: boolean, world: boolean, phone: boolean };
  mind: TiinyConfig;
  /** The ids of the commands that are off for this phone. */
  commandsOff: string[];
  /** Whether what is still being tried out may be used. */
  experiments: boolean;
};

/** Some of them anew; or a function, given those kept now, that says which. */
export type Change = Partial<Settings> | ((now: Settings) => Partial<Settings>);

/** Where they are kept: SQLite on the phone (store/db.ts), a Map in the tests. */
export type Keep = { get(name: string): string | null, set(name: string, value: string): void };

const NAME = 'settings';

export const defaultSettings = (): Settings => ({
  url: '',
  kind: null,
  daemons: false,
  daemon: 0,
  models: { large: '', quick: '', voice: '', music: '' },
  instructions: '',
  profile: { name: '', picture: '', about: '' },
  away: { home: true, world: false, phone: true },
  mind: { ...DEFAULT_MIND },
  commandsOff: [],
  experiments: false,
});

export function loadSettings(keep: Keep): Settings {
  let found: unknown;
  try {
    found = JSON.parse(keep.get(NAME) ?? '{}');
  } catch {
    found = {};
  }
  return known(found);
}

export function saveSettings(keep: Keep, settings: Settings): void {
  keep.set(NAME, JSON.stringify(known(settings)));
}

/** Only what a Settings holds, each part of the right kind or its default: an older build's, or a damaged one, still opens. */
function known(found: unknown): Settings {
  const out = like(defaultSettings(), found);
  const { kind, commandsOff } = (found ?? {}) as Partial<Settings>;
  out.kind = kind === 'owner' || kind === 'chat' ? kind : null;
  if (out.kind !== 'owner') out.away.world = false; // the gateway lets no other phone's words leave home
  out.commandsOff = Array.isArray(commandsOff) ? commandsOff.filter((id) => typeof id === 'string') : [];
  return out;
}

function like<T extends object>(standard: T, found: unknown): T {
  if (found === null || typeof found !== 'object') return standard;
  const out = { ...standard };
  for (const name of Object.keys(standard) as (keyof T)[]) {
    const was = (found as T)[name];
    const base = standard[name];
    if (base !== null && typeof base === 'object') out[name] = like(base, was);
    else if (was !== null && typeof was === typeof base) out[name] = was;
  }
  return out;
}
