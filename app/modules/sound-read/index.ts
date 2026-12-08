// Two things of files (SoundReadModule.swift): a sound of any kind iOS plays, read as a plain WAV; and a folder left out of backups. Null where the app was built without it.
import { requireOptionalNativeModule } from 'expo';

export type SoundRead = {
  /** 16-bit mono, at this many samples a second. Fails if it isn't a sound, or is longer than ten minutes. */
  wav(uri: string, rate: number): Promise<Uint8Array>;
  /** Leaves this folder, with all that is put in it, out of the iPhone's backups. */
  noBackup(folder: string): void;
};

export default requireOptionalNativeModule<SoundRead>('SoundRead');
