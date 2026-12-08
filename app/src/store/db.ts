import Storage from 'expo-sqlite/kv-store';

import type { Keep } from './settings';

/** Small things by name, in SQLite on the phone. Never the key. */
export const keep: Keep = {
  get: (name) => Storage.getItemSync(name),
  set: (name, value) => Storage.setItemSync(name, value),
};
