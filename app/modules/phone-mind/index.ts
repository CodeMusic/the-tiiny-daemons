// This iPhone's own AI (PhoneMindModule.swift). Null where the app was built without it.
import { requireOptionalNativeModule } from 'expo';

export type PhoneTurn = { role: 'user' | 'assistant', content: string };

export type PhoneMind = {
  /** Whether it can answer just now: a recent enough iOS, on an iPhone with Apple Intelligence on and downloaded. */
  available(): Promise<boolean>;
  /** The whole answer. On the way, "words" says all of it so far. Fails with the code "refused", "full" or "failed". */
  think(id: number, system: string, turns: PhoneTurn[], said: string): Promise<string>;
  stop(id: number): void;
  addListener(event: 'words', heard: (e: { id: number, text: string }) => void): { remove(): void };
};

export default requireOptionalNativeModule<PhoneMind>('PhoneMind');
