// Whether to think before answering, remembered on this phone.
import type { Keep } from '../store/settings';

/** The regular chat's if `daemon` is "", else the one for all the daemons: thinking can make them take minutes. */
export function thinkingSwitch(keep: Keep, daemon: string): { on(): boolean, set(on: boolean): void } {
  const key = daemon ? 'daemon-thinking' : 'chat-thinking';
  return { on: () => keep.get(key) === 'yes', set: (on) => keep.set(key, on ? 'yes' : 'no') };
}
