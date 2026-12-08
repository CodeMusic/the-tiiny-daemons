import { describe, expect, it } from 'vitest';
import { DAEMONS, daemonOf } from '../daemons/catalog';
import { contrast, themeFor, type Theme } from './theme';

// Every colour of words, and what it is written on.
const READ: [keyof Theme, (keyof Theme)[]][] = [
  ...(['text', 'soft', 'faint', 'tint', 'good', 'warn', 'bad'] as const).map((c): [keyof Theme, (keyof Theme)[]] => [c, ['page', 'card']]),
  ['text', ['fill']], ['soft', ['fill']], ['onTint', ['tint']], ['mineText', ['mine']], ['theirsText', ['theirs']],
];
const readable = (theme: Theme, name: string) => {
  for (const [words, on] of READ) for (const o of on) expect(contrast(theme[words], theme[o]), `${name}: ${words} on ${o}`).toBeGreaterThanOrEqual(4.5);
};

describe('the theme', () => {
  it('is plain and dark before a daemon is chosen, whatever the phone is', () => {
    const plain = themeFor(null, 'light');
    expect(plain).toEqual(themeFor(null, 'dark'));
    expect(plain.scheme).toBe('dark');
    expect(contrast(plain.page, '#000000')).toBeLessThan(1.3);
    readable(plain, 'plain');
  });

  it("is the daemon's own colours after, light or dark as the phone is", () => {
    const d = daemonOf(343)!;
    for (const scheme of ['light', 'dark'] as const) {
      const p = d.palette[scheme];
      expect(themeFor(d, scheme)).toMatchObject({
        scheme, page: p.bg, card: p.card, text: p.text, tint: p.accent, mine: p.mine, mineText: p.mineText, theirs: p.theirs, theirsText: p.theirsText,
      });
    }
  });

  it('can be read: all 399, light and dark', () => {
    expect(DAEMONS).toHaveLength(399);
    for (const d of DAEMONS) for (const scheme of ['light', 'dark'] as const) readable(themeFor(d, scheme), `${d.name}, ${scheme}`);
  });

  it('is nothing but colours', () => {
    for (const { scheme, ...colours } of [themeFor(null, 'dark'), ...DAEMONS.map((d) => themeFor(d, 'light'))]) {
      for (const c of Object.values(colours)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});

describe('what a sprite stands on', () => {
  it('shows up a black one, light or dark', () => {
    for (const theme of [themeFor(null, 'dark'), ...DAEMONS.flatMap((d) => [themeFor(d, 'light'), themeFor(d, 'dark')])]) expect(contrast(theme.stage, '#101010')).toBeGreaterThanOrEqual(3);
  });
});

describe('contrast', () => {
  it('is the WCAG ratio', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 2);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });
});
