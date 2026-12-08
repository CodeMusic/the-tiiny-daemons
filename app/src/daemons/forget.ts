import type { Answers } from '../chat/answers';
import type { Runs } from '../commands/runs';
import type { Chats } from '../store/chats';
import type { Clips } from '../voice/clips';
import type { Daemon } from './catalog';
import { talksWith } from './talk';

type Deps = { chats: Chats, answers: Answers, runs: Runs, clips: Clips, hush: () => void };

/** Deletes the conversation with a daemon, what was spoken in it, and every song and file. What it is like and how it feels are no part of that. */
export function forgetTalk(daemon: Daemon, { chats, answers, runs, clips, hush }: Deps): void {
  const talks = talksWith(chats, daemon);
  if (!talks.length) return;
  hush();
  for (const { id } of talks) {
    answers.stop(id);
    runs.forget(id);
  }
  clips.tidy();
}
