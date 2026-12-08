import { openDatabaseSync } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';

import { Chats } from './chats';
import type { Keep } from './settings';

/** Small things by name, in SQLite on the phone. Never the key. */
export const keep: Keep = {
  get: (name) => Storage.getItemSync(name),
  set: (name, value) => Storage.setItemSync(name, value),
};

const db = openDatabaseSync('chats.db');

/** Every conversation, in both modes. */
export const chats = new Chats({
  exec: (query) => db.execSync(query),
  run: (query, ...values) => db.runSync(query, values).lastInsertRowId,
  all: <T>(query: string, ...values: (string | number)[]) => db.getAllSync<T>(query, values),
});
