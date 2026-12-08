import { openDatabaseSync } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';

import { Minds } from '../mind/minds';
import { Clips } from '../voice/clips';
import { Voices } from '../voice/recipe';
import { Chats, type Sql } from './chats';
import { clipFiles } from './media';
import type { Keep } from './settings';

/** Small things by name, in SQLite on the phone. Never the key. */
export const keep: Keep = {
  get: (name) => Storage.getItemSync(name),
  set: (name, value) => Storage.setItemSync(name, value),
};

const db = openDatabaseSync('chats.db');

const sql: Sql = {
  exec: (query) => db.execSync(query),
  run: (query, ...values) => db.runSync(query, values).lastInsertRowId,
  all: <T>(query: string, ...values: (string | number)[]) => db.getAllSync<T>(query, values),
};

/** Every conversation, in both modes. */
export const chats = new Chats(sql);

/** Every daemon's mind that has been moved. */
export const minds = new Minds(sql);

/** Every daemon's voice that isn't the companion's. */
export const voices = new Voices(sql);

/** What was spoken, to be heard again. */
export const clips = new Clips(sql, clipFiles);
