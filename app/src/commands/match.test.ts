import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { first, fits, type When } from './match';

// The same file that tests the gateway's matcher (gateway/tests/test_commands.py).
type Case = When & { text: string, rest: string | null };
const CASES: Case[] = JSON.parse(readFileSync(new URL('../../../shared/command_cases.json', import.meta.url), 'utf8'));

describe('a message fits a command as it does on the home computer', () => {
  it('in every shared case', () => {
    expect(CASES.length).toBeGreaterThan(70);
    for (const c of CASES) expect(fits(c, c.text), JSON.stringify(c)).toBe(c.rest);
  });

  it('of those that fit, the first in the list', () => {
    const when = (words: string): When => ({ match: 'any', rules: [{ test: 'starts', words }] });
    const [a, b, c] = [when('no'), when('movie'), when('movie night')];
    expect(first([a, b, c], 'movie night')).toEqual({ command: b, rest: 'night' });
    expect(first([a, c, b], 'movie night')).toEqual({ command: c, rest: '' });
    expect(first([a], 'movie night')).toBeNull();
    expect(first([], 'movie night')).toBeNull();
  });
});
