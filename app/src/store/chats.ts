// Every conversation, on this phone only. The SQL runs on expo-sqlite (db.ts), or on Node's in the tests.

export type Mode = 'regular' | 'daemons';
export type Thread = { id: number, mode: Mode, daemon: string, title: string, model: string };
/** An answer is partial from the moment it is asked for until all of it has come, so one cut off by anything is still partial. */
export type State = 'whole' | 'partial';
export type Message = { id: number, thread: number, role: 'user' | 'assistant', text: string, thinking: string, by: string, state: State, at: number };

export type Sql = {
  exec(query: string): void;
  /** The new row's id. */
  run(query: string, ...values: (string | number)[]): number;
  all<T>(query: string, ...values: (string | number)[]): T[];
};

const TABLES = `
  CREATE TABLE IF NOT EXISTS threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT, mode TEXT NOT NULL, daemon TEXT NOT NULL, title TEXT NOT NULL, model TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, thread INTEGER NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
    thinking TEXT NOT NULL, "by" TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS messages_of ON messages (thread, id);
  PRAGMA user_version = 1;
`;

export class Chats {
  readonly #sql: Sql;
  readonly #now: () => number;

  constructor(sql: Sql, now: () => number = Date.now) {
    this.#sql = sql;
    this.#now = now;
    sql.exec(TABLES);
  }

  newThread({ mode, daemon = '', title, model }: { mode: Mode, daemon?: string, title: string, model: string }): number {
    return this.#sql.run('INSERT INTO threads (mode, daemon, title, model) VALUES (?, ?, ?, ?)', mode, daemon, title, model);
  }

  /** Those with anything said in them, the last spoken in first: by order, not by the clock, which can be changed. */
  threads(mode: Mode, daemon?: string): Thread[] {
    return this.#sql.all<Thread>(
      `SELECT t.* FROM threads t JOIN messages m ON m.thread = t.id
       WHERE t.mode = ? ${daemon === undefined ? '' : 'AND t.daemon = ?'} GROUP BY t.id ORDER BY MAX(m.id) DESC`,
      mode, ...(daemon === undefined ? [] : [daemon]),
    );
  }

  thread(id: number): Thread | null {
    return this.#sql.all<Thread>('SELECT * FROM threads WHERE id = ?', id)[0] ?? null;
  }

  setModel(id: number, model: string): void {
    this.#sql.run('UPDATE threads SET model = ? WHERE id = ?', model, id);
  }

  deleteThread(id: number): void {
    this.#together(() => {
      this.#sql.run('DELETE FROM messages WHERE thread = ?', id);
      this.#sql.run('DELETE FROM threads WHERE id = ?', id);
    });
  }

  messages(thread: number): Message[] {
    return this.#sql.all<Message>('SELECT * FROM messages WHERE thread = ? ORDER BY id', thread);
  }

  addMessage(thread: number, m: Pick<Message, 'role' | 'text' | 'by' | 'state'> & { thinking?: string }): number {
    return this.#sql.run(
      'INSERT INTO messages (thread, role, text, thinking, "by", state, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      thread, m.role, m.text, m.thinking ?? '', m.by, m.state, this.#now(),
    );
  }

  /** Nothing, if it has been deleted. */
  saveMessage(id: number, part: Partial<Pick<Message, 'text' | 'thinking' | 'by' | 'state'>>): void {
    const names = (['text', 'thinking', 'by', 'state'] as const).filter((n) => part[n] !== undefined);
    if (!names.length) return;
    this.#sql.run(`UPDATE messages SET ${names.map((n) => `"${n}" = ?`).join(', ')} WHERE id = ?`, ...names.map((n) => part[n]!), id);
  }

  /** What was said, and a place for its answer, both or neither. The answer's id. */
  begin(thread: number, words: string): number {
    return this.#together(() => {
      this.addMessage(thread, { role: 'user', text: words, by: '', state: 'whole' });
      return this.addMessage(thread, { role: 'assistant', text: '', by: '', state: 'partial' });
    });
  }

  #together<T>(work: () => T): T {
    this.#sql.exec('BEGIN');
    try {
      const out = work();
      this.#sql.exec('COMMIT');
      return out;
    } catch (e) {
      this.#sql.exec('ROLLBACK');
      throw e;
    }
  }
}
