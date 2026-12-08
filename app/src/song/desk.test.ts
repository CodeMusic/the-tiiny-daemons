import { beforeEach, describe, expect, it } from 'vitest';
import { Desk } from './desk';
import type { Plan } from './full';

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
    write: (text, given, signal) => {
      wrote.push(`${text}|${given}`);
      signal.addEventListener('abort', () => { stopped++; });
      return write(text);
    },
    check: () => wrong,
  };
});

describe('a song at the desk', () => {
  it('has its words written, shown, and made only once they are said yes to', async () => {
    open({ text: 'sing of rain', given: 'of rain' });
    expect(desk.now()).toEqual({ is: 'writing' });
    expect(wrote).toEqual(['sing of rain|of rain']);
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
    open({ text: 'sing', given: '' });
    await settle();
    desk.edit({ lyrics: ' snow \n\nsnow' });
    desk.edit({ title: 'Snow' });
    desk.yes();
    await settle();
    expect(out).toEqual([{ title: 'Snow', style: 'slow', lyrics: ' snow \n\nsnow' }]);
  });

  it('cancelled, is nothing, at any time', async () => {
    write = () => new Promise(() => {});
    open({ text: 'sing', given: '' });
    desk.no();
    await settle();
    expect([out, desk.now(), stopped]).toEqual([[null], null, 1]);
    write = async () => RAIN;
    open({ text: 'sing', given: '' });
    await settle();
    desk.no();
    desk.yes();
    await settle();
    expect(out).toEqual([null, null]);
  });

  it('cancelled, shows no words that come late', async () => {
    let come = (_: Plan) => {};
    write = () => new Promise((ok) => { come = ok; });
    open({ text: 'sing', given: '' });
    desk.no();
    come(RAIN);
    await settle();
    expect(desk.now()).toBe(null);
  });

  it('whose words are no good says why, and is not made until they are', async () => {
    open({ text: 'sing', given: '' });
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
    open({ text: 'sing of rain', given: 'of rain' });
    await settle();
    expect(desk.now()).toEqual({ is: 'wrong' });
    desk.yes();
    write = async () => RAIN;
    desk.again();
    expect(desk.now()).toEqual({ is: 'writing' });
    await settle();
    expect(desk.now()).toMatchObject({ is: 'words' });
    expect(wrote).toEqual(['sing of rain|of rain', 'sing of rain|of rain']);
    expect(out).toEqual([]);
  });

  it('or be written by the person', async () => {
    write = async () => null;
    open({ text: 'sing', given: '' });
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
    expect(wrote).toEqual(['Sing me a song about the rain|the rain']);
  });

  it('of nothing in particular, too', async () => {
    open(null);
    desk.about(' ');
    await settle();
    expect(wrote).toEqual(['Sing me a song.|']);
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
    open({ text: 'sing', given: '' });
    await settle();
    desk.no();
    expect(told).toBe(3);
  });
});
