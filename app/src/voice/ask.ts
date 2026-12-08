// Words to be spoken, sent to the gateway: the Tiiny's voice, or another that Settings allows.
import { sayable } from '../../vendor/companion/src/machine/say';
import { allowed } from '../minds/chain';
import type { Gateway } from '../net/gateway';
import { CutOff, within } from '../net/sse';
import type { Settings } from '../store/settings';

/** `by` is who spoke: "tiiny", or a home mind's name. */
export type Spoken = { audio: Uint8Array, ext: string, by: string };
export type AskVoice = (input: string, recipe: string, model: string, signal: AbortSignal) => Promise<Spoken>;

const BEGIN_MS = 120_000; // nothing is sent until there is sound, and a tunnel gives up at 125 s
const REACH_MS = 6_000; // but the gateway says at once that it is there
const IDLE_MS = 45_000;
const MOST = 24e6; // bytes: far more than a piece ever is

export const askVoice = (gateway: Gateway, away: Settings['away'], { beginMs = BEGIN_MS, reachMs = REACH_MS, idleMs = IDLE_MS } = {}): AskVoice => async (input, recipe, model, signal) => {
  const request = { model, input: sayable(input), voice: 'default', response_format: 'wav', instructions: sayable(recipe) };
  const connection = new AbortController();
  try {
    const { mind, length, body } = await within(() => Promise.race([
      gateway.speech(request, { allow: allowed(away), signal: connection.signal }),
      gateway.found(reachMs).then(() => new Promise<never>(() => {})), // there: only its answer is waited for
    ]), beginMs, signal);
    const reader = body.getReader();
    const pieces: Uint8Array[] = [];
    let got = 0;
    while (true) {
      const { done, value } = await within(() => reader.read(), idleMs, signal);
      if (done) break;
      pieces.push(value);
      got += value.length;
      if (got > MOST) throw new CutOff('cut');
    }
    if (length !== null && got !== length) throw new CutOff('cut');
    const audio = new Uint8Array(got);
    let at = 0;
    for (const p of pieces) {
      audio.set(p, at);
      at += p.length;
    }
    const ext = kindOf(audio);
    if (!ext) throw new CutOff('cut', 'not a sound');
    return { audio, ext, by: mind ?? 'tiiny' };
  } finally {
    connection.abort();
  }
};

/** What kind of sound it is, by its first bytes: the Tiiny calls a WAV an MP3. Null: none that this phone can play. */
function kindOf(audio: Uint8Array): string | null {
  const said = (from: number, to: number) => String.fromCharCode(...audio.subarray(from, to));
  if (said(0, 4) === 'RIFF') return 'wav';
  if (said(0, 3) === 'ID3' || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0)) return 'mp3';
  if (said(4, 8) === 'ftyp') return 'm4a';
  return said(0, 4) === 'fLaC' ? 'flac' : null;
}
