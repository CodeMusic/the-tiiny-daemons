import { describe, expect, it } from 'vitest';
import { thinkingSwitch } from './thinking';

const phone = () => {
  const kept = new Map<string, string>();
  return { kept, get: (key: string) => kept.get(key) ?? null, set: (key: string, value: string) => { kept.set(key, value); } };
};

describe('the thinking switch', () => {
  it('is off at first, and remembered', () => {
    const keep = phone();
    for (const daemon of ['', '343']) {
      expect(thinkingSwitch(keep, daemon).on()).toBe(false);
      thinkingSwitch(keep, daemon).set(true);
      expect(thinkingSwitch(keep, daemon).on()).toBe(true);
      thinkingSwitch(keep, daemon).set(false);
      expect(thinkingSwitch(keep, daemon).on()).toBe(false);
    }
  });

  it("the regular chat's and the daemons' leave each other alone", () => {
    const keep = phone();
    thinkingSwitch(keep, '').set(true);
    expect(thinkingSwitch(keep, '343').on()).toBe(false);
    thinkingSwitch(keep, '343').set(true);
    thinkingSwitch(keep, '').set(false);
    expect(thinkingSwitch(keep, '343').on()).toBe(true);
  });

  it('is one for all the daemons', () => {
    const keep = phone();
    thinkingSwitch(keep, '343').set(true);
    expect(thinkingSwitch(keep, '59').on()).toBe(true);
  });

  it('the regular one is where it always was', () => {
    const keep = phone();
    keep.set('chat-thinking', 'yes');
    expect(thinkingSwitch(keep, '').on()).toBe(true);
    expect(thinkingSwitch(keep, '343').on()).toBe(false);
  });
});
