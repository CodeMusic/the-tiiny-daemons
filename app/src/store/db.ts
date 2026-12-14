import { openDatabaseSync } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';

import { Dreams } from '../dream/dreams';
import { Minds } from '../mind/minds';
import { Clips } from '../voice/clips';
import { Voices } from '../voice/recipe';
import { Chats, type Sql } from './chats';
import { clipFiles } from './media';
import { opened } from './open';
import type { Keep } from './settings';

/** Small things by name, in SQLite on the phone. Never the key. */
export const keep: Keep = {
  get: (name) => Storage.getItemSync(name),
  set: (name, value) => Storage.setItemSync(name, value),
};

const got = opened(() => {
  keep.get('settings'); // in a database of its own
  const db = openDatabaseSync('chats.db');
  const sql: Sql = {
    exec: (query) => db.execSync(query),
    run: (query, ...values) => db.runSync(query, values).lastInsertRowId,
    all: <T>(query: string, ...values: (string | number)[]) => db.getAllSync<T>(query, values),
  };
  return {
    chats: new Chats(sql), // first: it looks whether the database is one this build knows
    minds: new Minds(sql),
    dreams: new Dreams(sql), // T-831: each daemon's nights on this phone
    voices: new Voices(sql),
    clips: new Clips(sql, clipFiles),
  };
});

/** Why nothing could be opened, if so: then there are none of those below, and index.ts shows no more of the app than that. */
export const trouble = 'trouble' in got ? got.trouble : null;

/**
 * Every conversation, in both modes; every daemon's mind that has been moved, and its dreams; every daemon's voice that isn't the companion's; and what was
 * spoken, to be heard again.
 */
export const { chats, minds, dreams, voices, clips } = 'store' in got ? got.store : ({} as never);
