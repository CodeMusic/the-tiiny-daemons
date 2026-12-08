import { describe, expect, it } from 'vitest';
import type { Model } from '../net/gateway';
import { choices, fractionOf, inStore, kindOf, sizeOf, sizeWords, slim, stateOf, suggested, timeWords } from './models';

describe('stateOf', () => {
  it('reads what a real Tiiny was seen to say', () => {
    expect(stateOf({ status: 'running', progress: 100 })).toBe('loaded');
    expect(stateOf({ status: 'downloaded', progress: 100 })).toBe('here');
    expect(stateOf({ status: 'not_downloaded', progress: 0 })).toBe('absent');
  });

  it.each([
    ['downloading', 34, 'coming'], ['downloading', undefined, 'coming'], ['Downloading', 100, 'coming'], ['queued', 0, 'coming'],
    ['paused', 12, 'coming'], ['pending', 3, 'coming'], ['pending', 100, 'loading'], ['not_downloaded', 34, 'coming'], ['odd', 34, 'coming'],
    ['loading', 100, 'loading'], ['starting', undefined, 'loading'], ['unloading', 100, 'leaving'], ['stopping', 100, 'leaving'],
    ['download_failed', 34, 'failed'], ['error', 100, 'failed'], ['cancelled', 34, 'absent'], ['odd', 100, 'here'], [undefined, undefined, 'here'],
  ])('and guesses at what it was not: %s at %s is %s', (status, progress, state) => {
    expect(stateOf({ status, progress })).toBe(state);
  });

  it('a progress that is no number is no progress', () => {
    expect(fractionOf({ progress: 34 })).toBe(0.34);
    expect(fractionOf({ progress: 340 })).toBe(1);
    for (const bad of [undefined, null, 'x', NaN]) expect(fractionOf({ progress: bad as never })).toBe(null);
  });
});

describe('sizes and kinds', () => {
  it("a model's size is its own, or in the store its tag's", () => {
    expect(sizeOf({ size: 17422442601 })).toBe(17422442601);
    expect(sizeOf({ tags: [{}, { size: 5 }] })).toBe(5);
    expect(sizeOf({ tags: null as never })).toBe(null);
    expect([17422442601, 2e9, 850e6, 3e5, null].map(sizeWords)).toEqual(['17.4 GB', '2.0 GB', '850 MB', '1 MB', 'size not known']);
  });

  it('how long, roughly', () => {
    expect([5, 61, 140, 3500, 5000, 9000, 40000].map(timeWords)).toEqual([
      'less than a minute left', 'about a minute left', 'about 2 minutes left', 'about 58 minutes left', 'about an hour left', 'about 3 hours left', 'about 11 hours left',
    ]);
  });

  it('kinds in plain words', () => {
    expect(['Image-Text-to-Text', 'Text Generation', 'Text-to-Speech', 'ASR', 'Music Generation', 'Text-to-Image', 'Image-to-3D', 'Text-to-Video', 'Text Embedding', undefined].map(kindOf))
      .toEqual(['Chat', 'Chat', 'Voice', 'Hearing', 'Music', 'Pictures', 'Pictures', 'Video', 'Other', 'Other']);
  });

  it('the store is kept light, and is searched by words and kind', () => {
    const rows = slim([
      { model_id: 'a/Big-One', name: 'Big One', type: 'Text Generation', tags: [{ size: 5 }], desc: 'long' } as never,
      { model_id: 'b/Voice', type: 'Text-to-Speech' },
    ]);
    expect(rows[0]).toEqual({ id: 'a/Big-One', name: 'Big One', kind: 'Chat', size: 5, npu_usage: undefined, params: undefined });
    expect(rows[1].name).toBe('Voice');
    const found = (words: string, kind: Parameters<typeof inStore>[2]) => inStore(rows, words, kind).map((r) => r.id);
    expect(found('', 'All')).toEqual(['a/Big-One', 'b/Voice']);
    expect(found(' one BIG ', 'All')).toEqual(['a/Big-One']);
    expect(found('', 'Voice')).toEqual(['b/Voice']);
    expect(found('big', 'Voice')).toEqual([]);
  });
});

describe('a model for each job', () => {
  const models: Model[] = [
    { id: 'small', type: 'Text Generation', status: 'running', npu_usage: 9 },
    { id: 'large', type: 'Image-Text-to-Text', status: 'running', npu_usage: 47 },
    { id: 'asleep', type: 'Text Generation', status: 'downloaded', npu_usage: 80 },
    { id: 'coming', type: 'Text Generation', status: 'downloading', progress: 3 },
    { id: 'tts', type: 'Text-to-Speech', status: 'running' },
    { id: 'Qwen3-TTS-VoiceDesign', type: 'Text-to-Speech', status: 'downloaded' },
    { id: 'ace', type: 'Music Generation', status: 'downloaded' },
  ];
  it('is offered from those on the Tiiny that can do it', () => {
    expect(choices('quick', models).map((m) => m.id)).toEqual(['small', 'large', 'asleep']);
    expect(choices('voice', models).map((m) => m.id)).toEqual(['tts', 'Qwen3-TTS-VoiceDesign']);
    expect(choices('music', models).map((m) => m.id)).toEqual(['ace']);
  });
  it('is picked sensibly: chat takes the first loaded, hard thinking the largest loaded, a voice one that can be designed', () => {
    expect((['quick', 'large', 'voice', 'music'] as const).map((j) => suggested(j, models)?.id)).toEqual(['small', 'large', 'Qwen3-TTS-VoiceDesign', 'ace']);
    expect(suggested('music', [])).toBeUndefined();
  });
});
