import { beforeEach, describe, expect, it } from 'vitest';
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
      mind: { strength: 1, returnHours: 4, ruminate: true, maxRounds: 3, drift: true, driftHours: 6, driftMost: 4, driftAt: 8, driftDays: 3, driftEvery: 1 },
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
