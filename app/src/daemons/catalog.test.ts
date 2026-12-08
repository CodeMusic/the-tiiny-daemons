import { describe, expect, it } from 'vitest';
import { DAEMONS, daemonOf, search, TYPES } from './catalog';

const names = (words: string, type: string | null = null) => search(words, type).map((d) => d.name);

describe('the daemons', () => {
  it('are all there, each found by its number, and nothing else is', () => {
    expect(DAEMONS).toHaveLength(399);
    for (const d of DAEMONS) expect(daemonOf(d.id)).toBe(d);
    for (const none of [0, -1, 1.5, 100000, NaN]) expect(daemonOf(none)).toBeNull();
  });

  it('are found by name, however it is typed', () => {
    expect(names('permafrost')).toEqual(['PERMAFROST']);
    expect(names('  PermaF ')).toEqual(['PERMAFROST']);
    expect(names('rover')).toEqual(['ROVERCUB', 'ROVERSEER', 'ROVERBYTE']);
    expect(names('no such daemon')).toEqual([]);
    expect(names('.*')).toEqual([]);
  });

  it('are all there when nothing is typed', () => {
    expect(search('  ', null)).toHaveLength(399);
  });

  it('are found by either type', () => {
    for (const type of TYPES) expect(search('', type)).toEqual(DAEMONS.filter((d) => d.types.includes(type)));
    expect(names('', 'FROZEN')).toContain('PERMAFROST'); // its first
    expect(names('', 'FLOW')).toContain('PERMAFROST'); // its second
  });

  it('are found by both at once', () => {
    expect(names('perma', 'FLOW')).toEqual(['PERMAFROST']);
    expect(names('perma', 'ENTROPY')).toEqual([]);
  });

  it('have their types, each once, and only those some daemon has', () => {
    expect(TYPES).toHaveLength(17);
    expect(new Set(TYPES).size).toBe(17);
    expect(TYPES).not.toContain('ORACLE');
  });
});
