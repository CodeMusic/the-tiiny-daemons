import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../mind/core';
import { defaultSettings, loadSettings, saveSettings, type Keep } from './settings';

let kept: Map<string, string>;
let keep: Keep;
beforeEach(() => {
  kept = new Map();
  keep = { get: (k) => kept.get(k) ?? null, set: (k, v) => void kept.set(k, v) };
});

describe('settings', () => {
  it('start as the design says', () => {
    expect(loadSettings(keep)).toEqual({
      url: '', kind: null, daemons: false, daemon: 0,
      models: { large: '', quick: '', voice: '', music: '' },
      instructions: '', profile: { name: '', picture: '', about: '' },
      away: { home: true, world: false, phone: true },
      mind: { ...DEFAULT_CONFIG, strength: 1 }, // T-831: the core's numbers, and the Tiiny's one of its own
      commandsOff: [], experiments: false,
    });
  });

  it('come back as they were kept', () => {
    const s = defaultSettings();
    s.url = 'https://a.example';
    s.kind = 'owner';
    s.daemons = true;
    s.daemon = 343;
    s.away.world = true;
    s.commandsOff = ['m1', 'phone:song'];
    s.experiments = true;
    saveSettings(keep, s);
    expect(loadSettings(keep)).toEqual(s);
  });

  it("let only an owner's words leave home, whatever was turned on before", () => {
    for (const [kind, world] of [['owner', true], ['chat', false], [null, false]] as const) {
      const s = { ...defaultSettings(), kind, away: { home: true, world: true, phone: true } };
      saveSettings(keep, s);
      expect(loadSettings(keep).away).toEqual({ home: true, world, phone: true });
      kept.set('settings', JSON.stringify(s)); // as a build before this one kept it
      expect(loadSettings(keep).away.world).toBe(world);
    }
  });

  it('kept by an older build, they gain what is new', () => {
    kept.set('settings', JSON.stringify({ url: 'https://a.example', away: { home: false } }));
    const s = loadSettings(keep);
    expect(s.url).toBe('https://a.example');
    expect(s.away).toEqual({ home: false, world: false, phone: true });
    expect(s.mind.returnHours).toBe(4);
  });

  it("kept by the build before ONE MIND, the mind's numbers carry over and the core's new ones take their defaults (T-831)", () => {
    kept.set('settings', JSON.stringify({ mind: { strength: 0.5, returnHours: 6, ruminate: true, maxRounds: 3, drift: true, driftHours: 6, driftMost: 4, driftAt: 8, driftDays: 3, driftEvery: 1 } }));
    const { mind } = loadSettings(keep);
    expect(mind.strength).toBe(0.5);
    expect(mind.returnHours).toBe(6);
    expect(mind.restlessPerH).toBe(DEFAULT_CONFIG.restlessPerH);
    expect(mind.healDays).toBe(DEFAULT_CONFIG.healDays);
  });

  it('damaged, they start again rather than stop the app', () => {
    for (const bad of ['{', 'null', '[]', '7', '{"away":null,"url":5,"kind":"king","daemon":"x","mind":{"strength":"x"},"commandsOff":{"0":"a"}}', '{"commandsOff":[5,null]}']) {
      kept.set('settings', bad);
      expect(loadSettings(keep), bad).toEqual(defaultSettings());
    }
  });

  it('keep no key, whatever they are handed', () => {
    saveSettings(keep, { ...defaultSettings(), key: 'secret-key' } as never);
    expect([...kept.values()].join()).not.toContain('secret-key');
  });

  it('one set of defaults is not another', () => {
    defaultSettings().away.home = false;
    expect(defaultSettings().away.home).toBe(true);
  });
});
