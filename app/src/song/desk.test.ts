import { beforeEach, describe, expect, it } from 'vitest';
import { Desk } from './desk';
import { PHONE_COMMANDS, sendTyped, type Choice, type Command, type Typed } from '../commands/run';
import { daemonOf } from '../daemons/catalog';
import { plan, type Plan } from './full';
import { songAsk } from './asking';

const RAIN: Plan = { title: 'Rain', style: 'slow', lyrics: 'rain\nrain' };
const settle = () => new Promise((ok) => setTimeout(ok, 0));

let desk: Desk;
let wrote: string[];
let stopped: number;
let write: (text: string) => Promise<Plan | null>;
let wrong: string | null;
let out: (Plan | null)[];
const open = (asked: Parameters<Desk['open']>[0]) => {
  void desk.open(asked).then((p) => out.push(p));
};

beforeEach(() => {
  desk = new Desk();
  wrote = [];
  stopped = 0;
  out = [];
  wrong = null;
  write = async () => RAIN;
  desk.how = {
    write: (text, signal) => {
      wrote.push(text);
      signal.addEventListener('abort', () => { stopped++; });
      return write(text);
    },
    check: () => wrong,
  };
});

describe('a song at the desk', () => {
  it('has its words written, shown, and made only once they are said yes to', async () => {
    open({ text: 'sing of rain' });
    expect(desk.now()).toEqual({ is: 'writing' });
    expect(wrote).toEqual(['sing of rain']);
    await settle();
    expect(desk.now()).toEqual({ is: 'words', plan: RAIN, wrong: null });
    await settle();
    expect(out).toEqual([]);
    desk.yes();
    await settle();
    expect(out).toEqual([RAIN]);
    expect(desk.now()).toBe(null);
  });

  it('is made in the words as they were changed', async () => {
    open({ text: 'sing' });
    await settle();
    desk.edit({ lyrics: ' snow \n\nsnow' });
    desk.edit({ title: 'Snow' });
    desk.yes();
    await settle();
    expect(out).toEqual([{ title: 'Snow', style: 'slow', lyrics: ' snow \n\nsnow' }]);
  });

  it('cancelled, is nothing, at any time', async () => {
    write = () => new Promise(() => {});
    open({ text: 'sing' });
    desk.no();
    await settle();
    expect([out, desk.now(), stopped]).toEqual([[null], null, 1]);
    write = async () => RAIN;
    open({ text: 'sing' });
    await settle();
    desk.no();
    desk.yes();
    await settle();
    expect(out).toEqual([null, null]);
  });

  it('cancelled, shows no words that come late', async () => {
    let come = (_: Plan) => {};
    write = () => new Promise((ok) => { come = ok; });
    open({ text: 'sing' });
    desk.no();
    come(RAIN);
    await settle();
    expect(desk.now()).toBe(null);
  });

  it('whose words are no good says why, and is not made until they are', async () => {
    open({ text: 'sing' });
    await settle();
    wrong = 'too long';
    desk.yes();
    await settle();
    expect(desk.now()).toMatchObject({ is: 'words', wrong: 'too long' });
    expect(out).toEqual([]);
    desk.edit({ lyrics: 'short' });
    expect(desk.now()).toMatchObject({ wrong: null });
    wrong = null;
    desk.yes();
    await settle();
    expect(out).toMatchObject([{ lyrics: 'short' }]);
  });

  it.each([async () => null, async () => { throw new Error('x'); }])('whose words did not come says so, once, and can try again', async (fails) => {
    write = fails;
    open({ text: 'sing of rain' });
    await settle();
    expect(desk.now()).toEqual({ is: 'wrong' });
    desk.yes();
    write = async () => RAIN;
    desk.again();
    expect(desk.now()).toEqual({ is: 'writing' });
    await settle();
    expect(desk.now()).toMatchObject({ is: 'words' });
    expect(wrote).toEqual(['sing of rain', 'sing of rain']);
    expect(out).toEqual([]);
  });

  it('or be written by the person', async () => {
    write = async () => null;
    open({ text: 'sing' });
    await settle();
    desk.mine();
    expect(desk.now()).toEqual({ is: 'words', plan: { title: '', style: '', lyrics: '' }, wrong: null });
  });

  it('can begin by asking what it is of', async () => {
    open(null);
    expect(desk.now()).toEqual({ is: 'about' });
    expect(wrote).toEqual([]);
    desk.about('  the rain ');
    await settle();
    expect(wrote).toEqual(['Sing me a song about the rain']);
  });

  it('of nothing in particular, too', async () => {
    open(null);
    desk.about(' ');
    await settle();
    expect(wrote).toEqual(['Sing me a song.']);
  });

  it('can begin with words it had before', () => {
    open({ plan: RAIN });
    expect(desk.now()).toEqual({ is: 'words', plan: RAIN, wrong: null });
    expect(wrote).toEqual([]);
  });

  it('one at a time', async () => {
    open({ plan: RAIN });
    open(null);
    await settle();
    expect(out).toEqual([null]);
    expect(desk.now()).toMatchObject({ is: 'words' });
  });

  it('tells whoever looks', async () => {
    let told = 0;
    desk.subscribe(() => { told++; });
    open({ text: 'sing' });
    await settle();
    desk.no();
    expect(told).toBe(3);
  });
});

describe('what was typed, all the way to the words shown', () => {
  const type = async (words: string, choice: Choice = 'run', settles = true, commands: Command[] = PHONE_COMMANDS) => {
    const did: string[] = [];
    const none = async () => { throw new Error('nobody is to be asked'); };
    desk.how = {
      check: () => null,
      write: (text, signal) => plan(daemonOf(1)!, { p: {}, m: {} } as never, text, { ask: none, cfg: {} as never, model: '', makers: { door: true, other: true }, signal }).catch(() => null),
    };
    const { ask, begin } = songAsk(async () => choice, async (asked) => {
      const going = desk.open(asked);
      await settle();
      const stage = desk.now();
      did.push(stage?.is === 'words' ? `words ${stage.plan.lyrics}` : `${stage?.is}`);
      if (settles) desk.yes(); else desk.no();
      const song = await going;
      return song && ((_, said) => did.push(`made ${song.lyrics} for ${said}`));
    });
    const sent = await sendTyped(words as Typed, {
      commands, fresh: async () => commands, gate: { busy: false }, ask, chat: () => did.push('chat'),
      run: (_, said) => begin()?.(1, said),
    });
    return { did, sent };
  };
  const three = 'Oh the river\nsing me home\nto the sea';

  it.each([`My lyrics:\n${three}`, `Make a song about rain\n${three}`, `Sing this:\n${three}`])('no word is lost, and none is added: %j', async (words) => {
    expect(await type(words)).toEqual({ sent: true, did: [`words ${three}`, `made ${three} for ${words}`] });
  });
  it("is settled on just so for a command of the home computer's that is for a song", async () => {
    const asked: unknown[] = [];
    const { ask, begin } = songAsk(async () => 'run', async (what) => { asked.push(what); return () => asked.push('begun'); });
    const serenade = { id: 'h1', name: 'Serenade', match: 'any' as const, rules: [{ test: 'starts' as const, words: 'serenade' }], confirm: true };
    const go = (command: Command) => sendTyped('serenade me' as Typed, { commands: [command], fresh: async () => [command], gate: { busy: false }, ask, chat: () => {}, run: () => begin()?.(1, 'x') });
    await go(serenade);
    expect(asked).toEqual([]);
    await go({ ...serenade, does: 'song' });
    expect(asked).toEqual([{ text: 'me' }, 'begun']);
  });
  it("and none of that command's own words is sung", async () => {
    const home: Command = { id: 'h1', name: 'Serenade', match: 'any', rules: [{ test: 'starts', words: 'serenade me' }], confirm: true, does: 'song' };
    const go = (words: string, settles = true) => type(words, 'run', settles, [home, ...PHONE_COMMANDS]);
    expect(await go(`serenade me\n${three}`)).toEqual({ sent: true, did: [`words ${three}`, `made ${three} for serenade me\n${three}`] });
    expect((await go('serenade me\nroses are red\nviolets are blue', false)).did).toEqual(['wrong']); // two lines: a model is asked, and here there is none
    expect(await go('Serenade me!', false)).toEqual({ sent: false, did: ['about'] });
    expect((await go(`Sing this:\n${three}`)).did[0]).toBe(`words ${three}`);
  });
  it('thought better of makes nothing', async () => {
    expect(await type(`My lyrics:\n${three}`, 'run', false)).toEqual({ sent: false, did: [`words ${three}`] });
    expect(await type(`My lyrics:\n${three}`, 'cancel')).toEqual({ sent: false, did: [] });
    expect(await type(`My lyrics:\n${three}`, 'chat')).toEqual({ sent: true, did: ['chat'] });
  });
});
