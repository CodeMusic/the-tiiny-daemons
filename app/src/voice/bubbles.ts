// A bubble's sound: each symbol's note as it pops in, then their chord, on the companion's harp; and its words, said in the daemon's own
// voice, made on the Tiiny before the bubble shows, so that a tap plays them at once. Kept in the cache: all of it can be made again.
import { Directory, File, Paths } from 'expo-file-system';
import { setAudioModeAsync } from 'expo-audio';

import { HARP } from '../../data/harp';
import { mixWav, wavPcm, type Voicing } from '../../vendor/companion/src/shared/songmix';
import type { Bubble } from '../daemons/bubbles';
import type { Daemon } from '../daemons/catalog';
import type { Gateway } from '../net/gateway';
import { keep, voices } from '../store/db';
import type { Settings } from '../store/settings';
import { askVoice } from './ask';
import { hush } from './running';
import { soundOf, soundOn } from './sound';
import { stepsOf, type Asker } from './steps';
import { sayable } from './words';

export const EMOJI_MS = 420; // one symbol after another, as the companion has it
const CHORD_AFTER_MS = 140;
const CHORD_MS = 1300;
const NOTE_MS = 520;
const KEPT = 24; // voices kept, the newest
const MAKING_MS = 90_000;

const folder = new Directory(Paths.cache, 'bubbles');
const uriOf = (name: string): string => new File(folder, name).uri;
const sound = soundOf(uriOf);

/** Its notes one by one, then together, with the root an octave down under them. */
export function bubbleVoicings(notes: number[]): Voicing[] {
  const out: Voicing[] = notes.map((midi, i) => ({ midi, at: i * EMOJI_MS, ms: NOTE_MS, vel: 0.62 }));
  const at = notes.length * EMOJI_MS + CHORD_AFTER_MS - EMOJI_MS / 2;
  for (const midi of notes) out.push({ midi, at, ms: CHORD_MS, vel: 0.5 });
  if (notes.length) out.push({ midi: notes[0] - 12, at, ms: CHORD_MS, vel: 0.32 });
  return out;
}

let harp: { pcm: Int16Array, how: Omit<typeof HARP, 'wav'> } | null = null;
const harpOf = () => {
  const { wav, ...how } = HARP;
  return (harp ??= { pcm: wavPcm(Uint8Array.from(atob(wav), (c) => c.charCodeAt(0))), how });
};

const safe = (id: string): string => id.replace(/[^0-9a-z]/gi, '-');

function write(name: string, bytes: Uint8Array): void {
  folder.create({ intermediates: true, idempotent: true });
  const file = new File(folder, name);
  file.create({ overwrite: true });
  file.write(bytes);
}

function chordFile(b: Pick<Bubble, 'id' | 'notes'>): string | null {
  if (!b.notes.length) return null;
  const name = `chord-${safe(b.id)}.wav`;
  if (!new File(folder, name).exists) {
    const { pcm, how } = harpOf();
    write(name, mixWav(bubbleVoicings(b.notes), [], pcm, how));
  }
  return name;
}

let going: AbortController | null = null;

async function play(name: string, asked: boolean): Promise<void> {
  going?.abort();
  const mine = new AbortController();
  going = mine;
  try {
    if (asked) {
      hush();
      await soundOn();
    } else {
      // it came by itself: under whatever else is playing, and not with the ring switch on silent
      await setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' });
    }
    await sound.play(name, mine.signal);
  } catch {
    // quiet is fine
  } finally {
    if (going === mine) {
      going = null;
      if (asked) sound.end();
    }
  }
}

/** Its chord. `asked`: a person tapped for it. */
export function chime(b: Pick<Bubble, 'id' | 'notes'>, asked = false): void {
  try {
    const name = chordFile(b);
    if (name) void play(name, asked);
  } catch {
    // quiet is fine
  }
}

export const stopBubble = (): void => going?.abort();

// ---- its words, said ----

function hashOf(words: string): string {
  let h = 2166136261;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}

const keyOf = (b: Bubble, daemon: Daemon, settings: Settings): string => hashOf(`${settings.models.voice}\n${voices.recipe(daemon)}\n${b.text ?? ''}`);

/** The file its words were made into, if they were, just so. */
export function voiceOf(b: Bubble, daemon: Daemon, settings: Settings): string | null {
  if (!b.text) return null;
  const start = `voice-${safe(b.id)}-${keyOf(b, daemon, settings)}.`;
  try {
    return folder.exists ? folder.list().map((f) => f.name).find((n) => n.startsWith(start)) ?? null : null;
  } catch {
    return null;
  }
}

/** Says its words, if they are here. False: they aren't. */
export function say(b: Bubble, daemon: Daemon, settings: Settings): boolean {
  const name = voiceOf(b, daemon, settings);
  if (!name) return false;
  void play(name, true);
  return true;
}

// Nothing is asked of the person for a bubble: if the voice isn't ready, there is no speech key.
const SILENT: Asker = { download: async () => false, load: async () => false, owner: () => {} };
let making = false;

/**
 * Makes the words of the bubbles to come, one after another, while nothing else is. Over when each is made, or can't be; never throws.
 * `made` is told after each, so that a speech key may show.
 */
export async function voiceAhead(gateway: Gateway, settings: Settings, daemon: Daemon, list: Bubble[], made: () => void): Promise<void> {
  if (making) return;
  making = true;
  try {
    for (const b of list) {
      if (!b.text || voiceOf(b, daemon, settings)) continue;
      const late = new AbortController();
      const timer = setTimeout(() => late.abort(), MAKING_MS);
      try {
        const model = await stepsOf(gateway, keep).press(settings, SILENT, late.signal).catch(() => null);
        if (!model) return;
        const { audio, ext } = await askVoice(gateway, settings.away)(sayable(b.text), voices.recipe(daemon), model, late.signal);
        write(`voice-${safe(b.id)}-${keyOf(b, daemon, settings)}.${ext}`, audio);
      } finally {
        clearTimeout(timer);
      }
      made();
    }
  } catch {
    // tried again when the bubbles are next looked at
  } finally {
    making = false;
    tidy();
  }
}

function tidy(): void {
  try {
    if (!folder.exists) return;
    const all = folder.list().filter((f): f is File => f instanceof File);
    const old = (prefix: string, most: number) => all
      .filter((f) => f.name.startsWith(prefix))
      .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0))
      .slice(most);
    for (const f of [...old('voice-', KEPT), ...old('chord-', KEPT * 2)]) f.delete();
  } catch {
    // next time
  }
}
