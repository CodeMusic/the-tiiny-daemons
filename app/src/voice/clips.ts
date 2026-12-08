// What was spoken, kept on this phone so that it can be heard again at once. The longest unheard goes first when there is too much; each
// goes when its conversation does.
import type { Files } from '../commands/runs';
import type { Sql } from '../store/chats';

const MOST = 100e6; // bytes: about half an hour of speech

export class Clips {
  readonly #sql: Sql;
  readonly #files: Files;
  readonly #most: number;
  #made = 0;

  constructor(sql: Sql, files: Files, most = MOST) {
    this.#sql = sql;
    this.#files = files;
    this.#most = most;
    sql.exec(`CREATE TABLE IF NOT EXISTS clips (
      message INTEGER NOT NULL, piece INTEGER NOT NULL, "key" TEXT NOT NULL, file TEXT NOT NULL, bytes INTEGER NOT NULL, heard INTEGER NOT NULL,
      PRIMARY KEY (message, piece))`);
  }

  /** The file of this piece of a message, if it was spoken just so: `key` is all that it was made from. */
  find(message: number, piece: number, key: string): string | null {
    const file = this.#sql.all<{ file: string }>('SELECT file FROM clips WHERE message = ? AND piece = ? AND "key" = ?', message, piece, key)[0]?.file ?? null;
    if (file) this.#sql.run('UPDATE clips SET heard = (SELECT MAX(heard) + 1 FROM clips) WHERE message = ? AND piece = ?', message, piece);
    return file;
  }

  /** Keeps it, in place of any that was there. Its file. */
  save(message: number, piece: number, key: string, ext: string, audio: Uint8Array): string {
    this.drop(message, piece);
    const file = this.once(ext, audio);
    this.#sql.run(
      'INSERT INTO clips (message, piece, "key", file, bytes, heard) VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(heard), 0) + 1 FROM clips))',
      message, piece, key, file, audio.length,
    );
    this.#shed();
    return file;
  }

  drop(message: number, piece: number): void {
    const was = this.#sql.all<{ file: string }>('SELECT file FROM clips WHERE message = ? AND piece = ?', message, piece)[0];
    if (!was) return;
    this.#sql.run('DELETE FROM clips WHERE message = ? AND piece = ?', message, piece);
    this.#files.remove(was.file);
  }

  /** A file that isn't to be kept: done() clears it away. */
  once(ext: string, audio: Uint8Array): string {
    const name = `${Date.now().toString(36)}-${++this.#made}.${ext}`;
    const file = this.#files.make(name);
    try {
      file.write(audio);
    } finally {
      file.close();
    }
    return name;
  }

  done(file: string): void {
    this.#files.remove(file);
  }

  /** Clears away those of conversations that were deleted, and whatever was left half done. */
  tidy(): void {
    const there = new Set(this.#files.names());
    for (const { message, piece, file, lost } of this.#sql.all<{ message: number, piece: number, file: string, lost: number }>(
      'SELECT message, piece, file, message NOT IN (SELECT id FROM messages) AS lost FROM clips',
    )) {
      if (lost || !there.has(file)) this.drop(message, piece);
      else there.delete(file);
    }
    for (const name of there) this.#files.remove(name);
  }

  #shed(): void {
    const all = this.#sql.all<{ message: number, piece: number, bytes: number }>('SELECT message, piece, bytes FROM clips ORDER BY heard');
    let total = all.reduce((sum, c) => sum + c.bytes, 0);
    for (const { message, piece, bytes } of all.slice(0, -1)) {
      if (total <= this.#most) return;
      this.drop(message, piece);
      total -= bytes;
    }
  }
}
