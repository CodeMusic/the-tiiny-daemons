import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import daemons from '../../data/daemons.json';
import { sayable } from '../../vendor/companion/src/machine/say';
import { speciesFacts } from '../../vendor/companion/src/psyche/personaof';
import { genderOf } from '../../vendor/companion/src/psyche/gender';
import { voiceRecipe } from '../../vendor/companion/src/psyche/voices';
import { SONGS, songOf } from '../../vendor/companion/src/damagotchi/ownsong';
import * as sing from '../../vendor/companion/src/psyche/sing';

describe('the copied daemons run in the app', () => {
  it('every daemon has a persona, a voice, a gender, a song and a sprite the index names', () => {
    expect(daemons).toHaveLength(399);
    const index = readFileSync(new URL('../../data/sprites.ts', import.meta.url), 'utf8');
    for (const d of daemons) {
      const f = speciesFacts(d.id, '');
      expect(f.name, String(d.id)).toBe(d.name);
      expect(f.said, d.name).toBeTruthy();
      expect(voiceRecipe({ types: d.types, category: d.category, name: d.name, species: d.id })).toBeTruthy();
      expect(genderOf(d.id, 0)).toBeDefined();
      expect(songOf(d.id).length, d.name).toBeGreaterThan(0);
      expect(existsSync(new URL(`../../data/${d.sprite}`, import.meta.url)), d.name).toBe(true);
      expect(index).toContain(`require("./${d.sprite}")`);
    }
  });

  it('the first daemon sings its own words', () => {
    const part = songOf(1)[0];
    expect(part.notes.length).toBeGreaterThan(0);
    expect(part.sung?.length).toBeGreaterThan(0);
    expect(SONGS.window).toBeGreaterThan(0);
  });

  it('DAEMONS is said DAY-mons', () => {
    expect(sayable('The daemons and the DAEMICOM')).toBe('The daymons and the Daymicom');
  });

  it('the singing words are there for the voice and the song', () => {
    expect(typeof sing.singAsk).toBe('function');
    expect(sing.SING_SYSTEM).toContain('JSON');
  });
});
