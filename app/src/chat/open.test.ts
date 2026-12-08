import { describe, expect, it } from 'vitest';
import { sendTyped, type Command, type Typed } from '../commands/run';
import { Chats } from '../store/chats';
import { memory } from '../store/memory';
import { Answers } from './answers';
import { OpenChat } from './open';

const command: Command = { id: 'c1', name: 'Lamp', confirm: false, match: 'any', rules: [{ test: 'is', words: 'lamp' }] };
const typed = (words: string) => words as Typed;

describe('the open conversation', () => {
  it('is the last one spoken in, then whichever was opened, whoever looks', () => {
    const chats = new Chats(memory());
    const old = chats.newThread({ mode: 'regular', title: '', model: '' });
    chats.begin(old, 'Hi');
    const open = new OpenChat(chats);
    expect(open.id()).toBe(old);
    let told = 0;
    const off = open.subscribe(() => { told++; });
    open.set(null);
    expect([open.id(), told]).toEqual([null, 1]);
    off();
  });

  // The regular chat is drawn anew on each change of mode. What it was sending must still hold the gate, and be seen when it goes.
  it('a message on its way holds the gate though the mode was changed and changed back, so no words are dropped', async () => {
    const chats = new Chats(memory());
    const answers = new Answers(chats);
    const thread = chats.newThread({ mode: 'regular', title: '', model: '' });
    chats.begin(thread, 'Hi');
    const open = new OpenChat(chats);
    let home = (_: Command[]) => {};
    const how = { ask: () => new Promise<never>(() => {}), system: '', model: '' };
    const draw = () => { // as Chat does
      const [here, gate] = [open.id(), open.gate];
      return (words: string) => sendTyped(typed(words), {
        commands: [command], fresh: () => new Promise((ok) => { home = ok; }), gate, ask: async () => 'run',
        run: () => {},
        chat: (said) => {
          const to = here ?? chats.newThread({ mode: 'regular', title: said, model: '' });
          answers.send(to, said, how);
          open.set(to);
        },
      });
    };
    const first = draw()('lamp'); // waiting on home
    const again = draw(); // to DAEMONS mode and back
    expect(await again('hello')).toBe(false); // not sent: the words stay in the box
    home([]); // that command is gone, so it is chatted
    expect(await first).toBe(true);
    expect(chats.messages(thread).filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['Hi', 'lamp']);
    expect(open.id()).toBe(thread);
    expect(open.gate.busy).toBe(false);
  });
});
