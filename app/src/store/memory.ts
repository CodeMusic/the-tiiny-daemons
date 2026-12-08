// For the tests only. Real SQLite, as on the phone.
import { DatabaseSync } from 'node:sqlite';

import type { Sql } from './chats';

export function memory(): Sql {
  const db = new DatabaseSync(':memory:');
  return {
    exec: (q) => db.exec(q),
    run: (q, ...p) => Number(db.prepare(q).run(...p).lastInsertRowid),
    all: <T>(q: string, ...p: (string | number)[]) => db.prepare(q).all(...p) as T[],
  };
}
