// The speaker pressed, with the real steps behind it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Gateway, type Npu, type StoreModel } from '../net/gateway';
import { within } from '../net/sse';
import { Chats } from '../store/chats';
import { memory } from '../store/memory';
import { defaultSettings } from '../store/settings';
import { FakeTiiny } from '../tiiny/fakeTiiny';
import { askVoice, type AskVoice } from './ask';
import { Clips } from './clips';
import { Voices } from './recipe';
import { Speaker } from './speak';
import { VOICE_MODEL } from './state';
import { Steps } from './steps';

class Home extends FakeTiiny {
  slow = 0; // ms, for the list
  npu = async (): Promise<Npu> => ({});
  store = async (): Promise<StoreModel[]> => [];
  constructor() {
    super();
    const { models } = this;
    this.models = async () => {
      const rows = await models();
      await new Promise((ok) => setTimeout(ok, this.slow));
      return rows;
    };
  }
}

const OWNER = { ...defaultSettings(), kind: 'owner' as const };
const never = () => new Promise<never>(() => {});
const wait = (s: number) => vi.advanceTimersByTimeAsync(s * 1000);
const A = { id: 1, text: 'One.' };
const B = { id: 2, text: 'Two.' };
let home: Home;
let steps: Steps;
let speaker: Speaker;
let heard: string[];
let prompts: string[];
let answer: () => Promise<boolean>;

beforeEach(() => {
  vi.useFakeTimers();
  const sql = memory();
  new Chats(sql);
  home = new Home();
  steps = new Steps(home, { get: () => 'yes', set: () => {} });
  heard = [];
  prompts = [];
  answer = async () => false;
  speaker = new Speaker({
    clips: new Clips(sql, { make: () => ({ write() {}, close() {} }), remove() {}, names: () => [] }, 1e6),
    voices: new Voices(sql),
    sound: {
      begin: async () => {},
      end: () => {},
      play: async () => { heard.push('played'); },
      say: async (text, signal) => { heard.push(`iPhone: ${text}`); if (text === 'Stuck.') await within(never, 1e9, signal); },
    },
  });
});
afterEach(() => vi.useRealTimers());

const asked: AskVoice = async (input) => {
  heard.push(input);
  return { audio: new Uint8Array(4), ext: 'wav', by: 'tiiny' };
};
const press = (m: { id: number, text: string }, ask: AskVoice = asked) => speaker.speak(m, null, {
  ask, voice: '', phone: true,
  ready: (signal) => steps.press(OWNER, {
    download: () => { prompts.push('download'); return answer(); },
    load: () => { prompts.push('load'); return answer(); },
    owner: () => { prompts.push('owner'); },
  }, signal),
});

describe('pressed again before the Tiiny has said what it has', () => {
  beforeEach(() => { home.slow = 1000; });

  it('another message is the one spoken, and the list is asked for once', async () => {
    home.set(VOICE_MODEL, 'running');
    void press(A);
    await wait(0.5);
    void press(B);
    await wait(5);
    expect([heard, home.count('models')]).toEqual([['Two.', 'played'], 1]);
  });
  it('pressed, stopped and pressed, it is spoken', async () => {
    home.set(VOICE_MODEL, 'running');
    void press(A);
    await wait(0.2);
    speaker.stop();
    void press(A);
    await wait(5);
    expect(heard).toEqual(['One.', 'played']);
  });
  it('stopped, nothing is asked of the person, at any step', async () => {
    home.store = async () => { speaker.stop(); return []; };
    void press(A); // stopped as the size is found
    await wait(5);
    void press(A);
    await wait(0.5);
    speaker.stop();
    await wait(5);
    home.set(VOICE_MODEL, 'downloaded');
    home.npu = async () => { speaker.stop(); return {}; };
    void press(A); // stopped as room is looked for
    await wait(5);
    expect([prompts, steps.now()]).toEqual([[], null]);
  });
  it('asks once, whichever is pressed', async () => {
    void press(A);
    await wait(0.5);
    void press(B);
    await wait(5);
    expect(prompts).toEqual(['download']);
  });
  it('a yes to what was asked counts, though the app was left meanwhile; and there are never two asked', async () => {
    let say = (_: boolean) => {};
    answer = () => new Promise((ok) => { say = ok; });
    void press(A);
    await wait(2);
    speaker.stop();
    void press(B);
    await wait(2);
    expect(prompts).toEqual(['download']);
    say(true);
    await wait(1);
    expect(home.count('download')).toBe(1);
  });
});

describe('what is waited for before the iPhone speaks', () => {
  const away = { home: true, world: false, phone: true };

  it('is under 20 s from an address that answers nothing', async () => {
    const gateway = new Gateway('http://localhost:1', 'k', { fetch: never });
    home.models = () => gateway.models();
    void press(A, askVoice(gateway, away));
    await wait(19);
    expect(heard).toEqual(['iPhone: One.']);
  });
  it('is under 20 s with the list already being asked for', async () => {
    const gateway = new Gateway('http://localhost:1', 'k', { fetch: never });
    home.models = () => gateway.models();
    steps.press(OWNER, { download: async () => false, load: async () => false, owner: () => {} }, new AbortController().signal).catch(() => {});
    await wait(3);
    void press(A, askVoice(gateway, away));
    await wait(19);
    expect(heard).toEqual(['iPhone: One.']);
  });
  it('is 40 s if the gateway is there and the Tiiny says nothing', async () => {
    const gateway = new Gateway('http://localhost:1', 'k', { fetch: async (url) => (url.endsWith('/health') ? new Response('{"ok":true,"gateway":"tiiny-daemons"}') : never()) });
    home.set(VOICE_MODEL, 'running');
    void press(A, askVoice(gateway, away));
    await wait(39);
    expect(heard).toEqual([]);
    await wait(2);
    expect(heard).toEqual(['iPhone: One.']);
  });
  it('a slow size or room is not waited for long', async () => {
    home.store = never;
    void press(A);
    await wait(10);
    home.set(VOICE_MODEL, 'downloaded');
    home.npu = never;
    void press(A);
    await wait(10);
    expect(prompts).toEqual(['download', 'load']);
  });
});

it("the iPhone's voice, if it is never heard to end, is taken to have been stopped", async () => {
  home.set(VOICE_MODEL, 'running');
  void press({ id: 3, text: 'Stuck. More words.' }, async () => { throw new Error('x'); });
  await wait(5);
  heard = [];
  void press({ id: 3, text: 'Stuck.' }, async () => { throw new Error('x'); });
  await wait(5);
  expect(speaker.doing(3)).toBe('speaking');
  await wait(60);
  expect([speaker.doing(3), heard, speaker.note(3)]).toEqual([null, ['iPhone: Stuck.'], expect.stringMatching(/iPhone/)]);
});
