// The tests' stand-in for this iPhone's own AI.
import type { PhoneMind, PhoneTurn } from '../../modules/phone-mind';

export type Asked = { id: number, system: string, turns: PhoneTurn[], said: string };
type Say = (text: string) => void;

/** `think` is given a way to say all the words so far. */
export function fakePhone(think: (say: Say, asked: Asked) => string | Promise<string>, able: () => boolean | Promise<boolean> = () => true) {
  const asked: Asked[] = [];
  const stopped: number[] = [];
  const listeners = new Set<(e: { id: number, text: string }) => void>();
  const mind: PhoneMind = {
    available: async () => able(),
    think: async (id, system, turns, said) => {
      const a = { id, system, turns, said };
      asked.push(a);
      return think((text) => { for (const l of [...listeners]) l({ id, text }); }, a);
    },
    stop: (id) => { stopped.push(id); },
    addListener: (_, heard) => {
      listeners.add(heard);
      return { remove: () => { listeners.delete(heard); } };
    },
  };
  return { mind, asked, stopped, listeners };
}

export const fault = (code: string) => Object.assign(new Error('Apple says something'), { code });
