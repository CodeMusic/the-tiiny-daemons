// Every conversation, on this phone only. The SQL runs on expo-sqlite (db.ts), or on Node's in the tests.

export type Mode = 'regular' | 'daemons';
export type Thread = { id: number, mode: Mode, daemon: string, title: string, model: string };
/** An answer is partial from the moment it is asked for until all of it has come, so one cut off by anything is still partial. */
export type State = 'whole' | 'partial';
/** 'asked' is words that ran a command, and 'ran' what came of it. Neither is the model's business: they are not 'user' and 'assistant'. */
export type Role = 'user' | 'assistant' | 'asked' | 'ran';
export type Message = { id: number, thread: number, role: Role, text: string, thinking: string, by: string, state: State, at: number };
/** A command's part of its 'ran' message. `job` is its id at the gateway; `file` is what it sent, kept here; `why` is what went wrong. */
export type Run = { message: number, name: string, job: string, state: 'starting' | 'going' | 'done' | 'failed', mime: string, file: string, why: string };

/**
 * A song's part of its 'ran' message. `daemon` is its number, and `times` how often its melody is gone through if only a voice comes.
 * `made`, once it is, is which came: that voice, or a song that is whole. `bytes` is what it takes up. `request` is what home is asked after it by, until it says how.
 */
export type Song = { message: number, daemon: number, title: string, style: string, lyrics: string, times: number, made: '' | 'voice' | 'song', bytes: number, request: string };
export type NewSong = Omit<Song, 'message' | 'made' | 'bytes' | 'request'>;

/** What a daemon said of what a command did: `message` is the 'ran' one. Only ever shown: it is in no conversation that a model is sent. */
export type Retelling = { message: number, text: string, by: string };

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
  CREATE TABLE IF NOT EXISTS runs (
    message INTEGER PRIMARY KEY, name TEXT NOT NULL, job TEXT NOT NULL, state TEXT NOT NULL, mime TEXT NOT NULL, file TEXT NOT NULL, why TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS retellings (message INTEGER PRIMARY KEY, text TEXT NOT NULL, "by" TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS songs (
    message INTEGER PRIMARY KEY, daemon INTEGER NOT NULL, title TEXT NOT NULL, style TEXT NOT NULL, lyrics TEXT NOT NULL, times INTEGER NOT NULL,
    made TEXT NOT NULL, bytes INTEGER NOT NULL, request TEXT NOT NULL DEFAULT '');
`;

/** The database's version. Put up by one for a change that is more than a table it lacks, with a step below that makes it. */
export const VERSION = 4;

/** STEPS[n] makes a database of version n of one of n - 1, the other classes' tables too. A new install needs none of them. */
const STEPS: Record<number, (sql: Sql) => void> = {};

/** A newer build's, whose ways this one can't know. */
export class NewerDatabase extends Error {
  override name = 'NewerDatabase';
}

export class Chats {
  readonly #sql: Sql;
  readonly #now: () => number;

  constructor(sql: Sql, now: () => number = Date.now) {
    this.#sql = sql;
    this.#now = now;
    const was = sql.all<{ user_version: number }>('PRAGMA user_version')[0].user_version;
    if (was > VERSION) throw new NewerDatabase(); // before anything is written
    this.#together(() => {
      if (was) for (let v = was + 1; v <= VERSION; v++) STEPS[v]?.(sql);
      sql.exec(TABLES);
      if (!sql.all("SELECT 1 FROM pragma_table_info('songs') WHERE name = 'request'").length) sql.exec("ALTER TABLE songs ADD COLUMN request TEXT NOT NULL DEFAULT ''");
      if (was < VERSION) sql.exec(`PRAGMA user_version = ${VERSION}`);
    });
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
      this.#sql.run('DELETE FROM retellings WHERE message IN (SELECT id FROM messages WHERE thread = ?)', id);
      this.#sql.run('DELETE FROM songs WHERE message IN (SELECT id FROM messages WHERE thread = ?)', id);
      this.#sql.run('DELETE FROM runs WHERE message IN (SELECT id FROM messages WHERE thread = ?)', id);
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
    this.#update('messages', 'id', id, part);
  }

  /** What was said, and a place for its answer, both or neither. The answer's id. */
  begin(thread: number, words: string): number {
    return this.#together(() => {
      this.addMessage(thread, { role: 'user', text: words, by: '', state: 'whole' });
      return this.addMessage(thread, { role: 'assistant', text: '', by: '', state: 'partial' });
    });
  }

  /** What was typed, and a place for what comes of the command it ran, both or neither; and the song, if it is one. The place's id. */
  beginRun(thread: number, words: string, name: string, song?: NewSong, request = ''): number {
    return this.#together(() => {
      this.addMessage(thread, { role: 'asked', text: words, by: '', state: 'whole' });
      const id = this.addMessage(thread, { role: 'ran', text: '', by: '', state: 'whole' });
      this.#sql.run("INSERT INTO runs (message, name, job, state, mime, file, why) VALUES (?, ?, '', 'starting', '', '', '')", id, name);
      if (song) this.#sql.run("INSERT INTO songs (message, daemon, title, style, lyrics, times, made, bytes, request) VALUES (?, ?, ?, ?, ?, ?, '', 0, ?)", id, song.daemon, song.title, song.style, song.lyrics, song.times, request);
      return id;
    });
  }

  run(message: number): Run | null {
    return this.#sql.all<Run>('SELECT * FROM runs WHERE message = ?', message)[0] ?? null;
  }

  runs(thread: number): Run[] {
    return this.#sql.all<Run>('SELECT r.* FROM runs r JOIN messages m ON m.id = r.message WHERE m.thread = ? ORDER BY m.id', thread);
  }

  song(message: number): Song | null {
    return this.#sql.all<Song>('SELECT * FROM songs WHERE message = ?', message)[0] ?? null;
  }

  songs(thread: number): Song[] {
    return this.#sql.all<Song>('SELECT s.* FROM songs s JOIN messages m ON m.id = s.message WHERE m.thread = ? ORDER BY m.id', thread);
  }

  /** Nothing, if it has been deleted. */
  saveSong(message: number, part: Partial<Pick<Song, 'made' | 'bytes'>>): void {
    this.#update('songs', 'message', message, part);
  }

  /** The files of every song there is one of, the newest first. */
  songFiles(): { message: number, file: string, bytes: number }[] {
    return this.#sql.all("SELECT s.message, r.file, s.bytes FROM songs s JOIN runs r ON r.message = s.message WHERE r.file <> '' ORDER BY s.message DESC");
  }

  /** A command's run, with the conversation it is in, the words that ran it, and the words that came back. */
  ran(message: number): { run: Run, thread: Thread, asked: string, text: string } | null {
    const run = this.run(message);
    const m = this.#sql.all<Message>('SELECT * FROM messages WHERE id = ?', message)[0];
    const thread = m && this.thread(m.thread);
    if (!run || !thread) return null;
    const asked = this.#sql.all<Message>("SELECT * FROM messages WHERE thread = ? AND id < ? AND role = 'asked' ORDER BY id DESC LIMIT 1", m.thread, message)[0];
    return { run, thread, asked: asked?.text ?? '', text: m.text };
  }

  retold(thread: number): Retelling[] {
    return this.#sql.all<Retelling>('SELECT r.* FROM retellings r JOIN messages m ON m.id = r.message WHERE m.thread = ? ORDER BY m.id', thread);
  }

  /** Nothing, if what it is of has been deleted. */
  saveRetelling({ message, text, by }: Retelling): void {
    if (this.run(message)) this.#sql.run('INSERT OR REPLACE INTO retellings (message, text, "by") VALUES (?, ?, ?)', message, text, by);
  }

  /** Every file that a command sent, in any conversation. */
  runFiles(): string[] {
    return this.#sql.all<{ file: string }>("SELECT file FROM runs WHERE file <> ''").map((r) => r.file);
  }

  /** Nothing, if it has been deleted. */
  saveRun(message: number, { text, ...part }: Partial<Omit<Run, 'message' | 'name'>> & { text?: string }): void {
    this.#together(() => {
      if (text !== undefined) this.saveMessage(message, { text });
      this.#update('runs', 'message', message, part);
    });
  }

  // The names are our own, from the types above: never anybody's words.
  #update(table: string, key: string, id: number, part: Record<string, string | number | undefined>): void {
    const set = Object.entries(part).filter((e): e is [string, string | number] => e[1] !== undefined);
    if (set.length) this.#sql.run(`UPDATE ${table} SET ${set.map(([n]) => `"${n}" = ?`).join(', ')} WHERE ${key} = ?`, ...set.map(([, v]) => v), id);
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
