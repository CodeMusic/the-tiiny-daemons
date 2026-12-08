// A sound file of any kind iOS plays, read as a plain WAV (SoundReadModule.swift). Null where the app was built without it.
import { requireOptionalNativeModule } from 'expo';

export type SoundRead = {
  /** 16-bit mono, at this many samples a second. Fails if it isn't a sound, or is longer than ten minutes. */
  wav(uri: string, rate: number): Promise<Uint8Array>;
};

export default requireOptionalNativeModule<SoundRead>('SoundRead');
