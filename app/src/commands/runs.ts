// Commands being run: each is a job on the home computer, and a bubble in a conversation, kept in the database. So an app closed part
// way finds it again by the job's id. It is asked after only while somebody looks, and is never started twice.
// What comes back is data: it is kept just as it came, and shown, and it never starts or changes anything. In DAEMONS mode it is also
// told, once, to the daemon's mind at home or on this phone, which says it in its own way (daemons/retell.ts), shown beside it.
import { GatewayError, type Gateway, type Job } from '../net/gateway';
import { CutOff, within } from '../net/sse';
import type { Chats, Retelling, Run } from '../store/chats';

/** Where the files go that commands send: the app's own folder (store/media.ts), or a Map in the tests. */
export type Files = {
  make(name: string): { write(bytes: Uint8Array): void, close(): void };
  remove(name: string): void;
  names(): string[];
};
/** How one is getting on. `unfetched`: what it made could not be fetched, and no more tries will be made until it is come back to. */
export type Seen = { progress: number, waiting: boolean, away: boolean, unfetched?: boolean };
export type Shown = 'picture' | 'sound' | 'video';

type Home = Pick<Gateway, 'job' | 'jobFile'>;
type Look = { thread: number, home: Home, over: boolean, following: Set<number>, wake: Set<() => void> };

const KINDS = new Map<string, [Shown, string]>([
  ['image/png', ['picture', 'png']], ['image/jpeg', ['picture', 'jpg']], ['image/gif', ['picture', 'gif']], ['image/webp', ['picture', 'webp']],
  ['audio/mpeg', ['sound', 'mp3']], ['audio/mp4', ['sound', 'm4a']], ['audio/wav', ['sound', 'wav']],
  ['video/mp4', ['video', 'mp4']], ['video/quicktime', ['video', 'mov']],
]);
const TRIES = 3;

/** How a file of this kind is shown; null: it isn't. */
export const shownAs = (mime: string): Shown | null => KINDS.get(mime)?.[0] ?? null;

// DRAFT, all of them.
const UNSURE = "Your home computer didn't answer, so this may or may not have run.";
const GONE = 'Your home computer no longer knows about this. It may or may not have finished.';
const FILE_GONE = 'Your home computer no longer has what this made.';
const FAILED = "That didn't work.";
const REFUSED = new Map([
  [403, 'This phone may not use that command.'],
  [404, 'Your home computer no longer has that command.'],
  [409, "That command was changed on your home computer, so it didn't run."],
  [429, "Your home computer is busy, so this didn't run. Try again soon."],
]);

export class Runs {
  readonly #chats: Chats;
  readonly #files: Files;
  readonly #ms: { pauseMs: number, mostMs: number, idleMs: number };
  readonly #starting = new Set<number>();
  readonly #fetching = new Map<number, Promise<void>>();
  readonly #tries = new Map<number, number>();
  readonly #seen = new Map<number, Seen>();
  readonly #told = new Set<() => void>();
  readonly #done = new Set<(message: number) => void>();
  #look: Look | null = null;
  #rounds = 0;

  constructor(chats: Chats, files: Files, { pauseMs = 1_000, mostMs = 6_000, idleMs = 45_000 } = {}) {
    this.#chats = chats;
    this.#files = files;
    this.#ms = { pauseMs, mostMs, idleMs };
  }

  /** Adds a bubble for it, and starts it: once, whatever happens. */
  begin(thread: number, words: string, name: string, start: () => Promise<Job>): void {
    const id = this.#chats.beginRun(thread, words, name);
    this.#starting.add(id);
    this.#round();
    (async () => start())().then(
      (job) => this.#hear(id, job),
      (e) => this.#save(id, { state: 'failed', why: whyNot(e) }),
    ).catch(() => {}).finally(() => { // the phone couldn't keep it: it is as if there had been no answer
      this.#starting.delete(id);
      if (this.#look?.thread === thread) this.#follow(id, this.#look);
    });
  }

  /** Follows whatever is still going in this conversation, until told to stop. One conversation is looked at, at a time. */
  look(thread: number, home: Home): () => void {
    const end = (l: Look) => {
      l.over = true;
      for (const wake of l.wake) wake();
      if (this.#look === l) this.#look = null;
    };
    const returned = this.#look?.thread !== thread || this.#look.home !== home;
    if (this.#look) end(this.#look);
    const look: Look = { thread, home, over: false, following: new Set(), wake: new Set() };
    this.#look = look;
    for (const { message } of this.#chats.runs(thread)) {
      if (returned && this.#tries.delete(message)) this.#see(message, { progress: 1, waiting: false, away: false });
      this.#follow(message, look);
    }
    return () => end(look);
  }

  /** Deletes a conversation, and the files that commands sent to it. */
  forget(thread: number): void {
    const files = this.#chats.runs(thread).map((r) => r.file).filter(Boolean);
    this.#chats.deleteThread(thread);
    for (const file of files) this.#files.remove(file);
  }

  /** Clears away files that came to nothing: the app was closed as one arrived, or as a conversation was deleted. */
  tidy(): void {
    const kept = new Set(this.#chats.runFiles());
    for (const name of this.#files.names()) if (!kept.has(name)) this.#files.remove(name);
  }

  /** Tells of each that is done, once it is kept and shown. */
  onDone = (tell: (message: number) => void): (() => void) => {
    this.#done.add(tell);
    return () => { this.#done.delete(tell); };
  };

  /** Keeps what a daemon said of one, to be shown after it. */
  retell(said: Retelling): void {
    this.#chats.saveRetelling(said);
    this.#round();
  }

  /** How one is getting on, if that is known. The same object until it changes. */
  seen = (message: number): Seen | null => this.#seen.get(message) ?? null;

  /** Changes whenever what is kept of any does. */
  rounds = (): number => this.#rounds;

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };

  async #follow(id: number, look: Look): Promise<void> {
    if (look.following.has(id)) return;
    look.following.add(id);
    try {
      for (let turn = 0; !look.over; turn++) {
        const run = this.#chats.run(id);
        if (!run || !this.#unfinished(run)) return;
        if (await this.#step(run, look.home)) continue;
        await this.#pause(Math.min(this.#ms.pauseMs * 1.2 ** turn, this.#ms.mostMs), look);
      }
    } catch {
      // the phone couldn't read or keep it: tried again the next time it is looked at
    } finally {
      look.following.delete(id);
    }
  }

  #unfinished(run: Run): boolean {
    if (run.state === 'starting') return !this.#starting.has(run.message); // one just begun is followed once it has an answer
    if (run.state === 'going') return true;
    return run.state === 'done' && !run.file && !run.why && shownAs(run.mime) !== null && (this.#tries.get(run.message) ?? 0) < TRIES;
  }

  /** Whether it got anywhere. */
  async #step(run: Run, home: Home): Promise<boolean> {
    const id = run.message;
    if (run.state === 'starting') {
      this.#save(id, { state: 'failed', why: UNSURE });
      return true;
    }
    try {
      if (run.state === 'going') return this.#hear(id, await home.job(run.job));
      await this.#fetchOnce(run, home);
      return true;
    } catch (e) {
      const said = e instanceof GatewayError ? e : null;
      if (said?.status === 404 && said.message === (run.state === 'going' ? 'no such job' : 'no such file')) {
        this.#save(id, run.state === 'going' ? { state: 'failed', why: GONE } : { why: FILE_GONE });
        return true;
      }
      if (run.state === 'done' && !(said && (said.status === 0 || said.status >= 500))) {
        const tries = (this.#tries.get(id) ?? 0) + 1;
        this.#tries.set(id, tries);
        if (tries >= TRIES) this.#see(id, { progress: 1, waiting: false, away: false, unfetched: true });
      } else this.#see(id, { ...(this.seen(id) ?? { progress: 0, waiting: false }), away: true });
      return false;
    }
  }

  /** What the home computer says of it. Whether it is over. */
  #hear(id: number, job: Job): boolean {
    const run = this.#chats.run(id);
    if (!run || run.state === 'done') return true; // deleted, or another look heard first
    if (job.state === 'failed') {
      this.#save(id, { state: 'failed', why: job.error ? `That didn't work: ${job.error}.` : FAILED });
      return true;
    }
    const starting = run?.state === 'starting';
    if (starting && (typeof job.id !== 'string' || !job.id)) { // nothing to ask after it by
      this.#save(id, { state: 'failed', why: UNSURE });
      return true;
    }
    this.#see(id, { progress: job.progress ?? 0, waiting: job.state === 'queued', away: false });
    if (job.state === 'done') {
      this.#save(id, { state: 'done', ...(starting && { job: job.id }), text: job.text ?? '', mime: (job.mime ?? '').split(';')[0].trim().toLowerCase() });
      for (const tell of [...this.#done]) tell(id);
    } else if (starting) this.#save(id, { state: 'going', job: job.id });
    return job.state === 'done';
  }

  /** However many look at once. */
  #fetchOnce(run: Run, home: Home): Promise<void> {
    let going = this.#fetching.get(run.message);
    if (!going) {
      going = this.#fetch(run, home).finally(() => this.#fetching.delete(run.message));
      this.#fetching.set(run.message, going);
    }
    return going;
  }

  async #fetch({ message: id, job, mime }: Run, home: Home): Promise<void> {
    const { body, length } = await within(() => home.jobFile(job), this.#ms.idleMs);
    const reader = body.getReader();
    const name = `${id}.${KINDS.get(mime)![1]}`;
    try {
      const file = this.#files.make(name);
      let got = 0;
      try {
        while (true) {
          const { done, value } = await within(() => reader.read(), this.#ms.idleMs);
          if (done) break;
          file.write(value);
          got += value.length;
        }
      } finally {
        file.close();
      }
      if (length !== null && got !== length) throw new CutOff('silent');
      if (!this.#chats.run(id)) this.#files.remove(name); // deleted meanwhile
      else this.#save(id, { file: name });
    } catch (e) {
      reader.cancel().catch(() => {});
      this.#files.remove(name);
      throw e;
    }
  }

  #pause(ms: number, look: Look): Promise<void> {
    if (look.over) return Promise.resolve();
    return new Promise((ok) => {
      const go = () => {
        clearTimeout(timer);
        look.wake.delete(go);
        ok();
      };
      const timer = setTimeout(go, ms);
      look.wake.add(go);
    });
  }

  #see(id: number, now: Seen): void {
    const was = this.#seen.get(id);
    if (was && was.progress === now.progress && was.waiting === now.waiting && was.away === now.away && was.unfetched === now.unfetched) return;
    this.#seen.set(id, now);
    this.#tell();
  }

  #save(id: number, part: Parameters<Chats['saveRun']>[1]): void {
    this.#chats.saveRun(id, part);
    this.#round();
  }

  #round(): void {
    this.#rounds++;
    this.#tell();
  }

  #tell(): void {
    for (const tell of [...this.#told]) tell();
  }
}

/** Why one that was asked for didn't begin, if it didn't. */
function whyNot(e: unknown): string {
  if (!(e instanceof GatewayError)) return FAILED;
  if (e.message === "the home computer can't read its commands") return "Your home computer can't read its commands now. Look at the commands page there.";
  if (e.status === 0 || e.status >= 500) return UNSURE;
  return REFUSED.get(e.status) ?? `Your gateway couldn't do that (${e.status}).`;
}
