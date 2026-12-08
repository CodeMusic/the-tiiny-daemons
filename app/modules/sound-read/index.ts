// Two things of files (SoundReadModule.swift): a sound of any kind iOS plays, read as a plain WAV; and whether a folder is in backups. Null where the app was built without it.
import { requireOptionalNativeModule } from 'expo';

export type SoundRead = {
  /** 16-bit mono, at this many samples a second. Fails if it isn't a sound, or is longer than ten minutes. */
  wav(uri: string, rate: number): Promise<Uint8Array>;
  /** Whether this folder, with all that is put in it, is to be in the iPhone's backups. */
  inBackup(folder: string, kept: boolean): void;
};

export default requireOptionalNativeModule<SoundRead>('SoundRead');
