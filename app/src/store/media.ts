// Files of the app's own: what commands sent, what was spoken, and songs, each in a folder. Only a file's name is kept in the database: where an
// app's documents are changes when it is updated.
import { Directory, File, FileMode, Paths } from 'expo-file-system';

import soundRead from '../../modules/sound-read';
import type { Files } from '../commands/runs';

function filesIn(folder: Directory): Files {
  return {
    make: (name) => {
      folder.create({ intermediates: true, idempotent: true });
      const file = new File(folder, name);
      file.create({ overwrite: true });
      const handle = file.open(FileMode.WriteOnly);
      return { write: (bytes) => handle.writeBytes(bytes), close: () => handle.close() };
    },
    remove: (name) => {
      try {
        const file = new File(folder, name);
        if (file.exists) file.delete();
      } catch {
        // cleared away when the app is next opened
      }
    },
    names: () => (folder.exists ? folder.list().map((f) => f.name) : []),
  };
}

const sent = new Directory(Paths.document, 'commands');
const spoken = new Directory(Paths.document, 'spoken');
const songs = new Directory(Paths.cache, 'songs');

// What was spoken can be made again from its words, so it isn't to fill a backup. What commands sent, and songs made to order, can't be made
// the same again: they are to be in it, whatever an earlier build said. (iOS leaves the cache out by itself.)
for (const [folder, kept] of [[sent, true], [spoken, false]] as const) {
  try {
    folder.create({ intermediates: true, idempotent: true });
    soundRead?.inBackup(folder.uri, kept);
  } catch {
    // it is as it was
  }
}

/** Pictures, sounds and videos that commands sent. */
export const media = filesIn(sent);
export const mediaUri = (name: string): string => new File(sent, name).uri;

const shared = new Directory(Paths.cache, 'shared');

/** Clears away the last of those. */
export function clearShared(): void {
  if (shared.exists) shared.delete();
}

/** A copy of one of those, under a name fit for a person, to hand to another app. */
export function namedCopy(name: string, as: string): string {
  clearShared();
  shared.create({ intermediates: true, idempotent: true });
  const words = as.replace(/[^\p{L}\p{N} '’,!-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim() || 'Song';
  const copy = new File(shared, `${words}.${name.split('.').at(-1)}`);
  new File(sent, name).copySync(copy);
  return copy.uri;
}

/** What was spoken. */
export const clipFiles = filesIn(spoken);
export const clipUri = (name: string): string => new File(spoken, name).uri;

/** Daemons' songs, as last made: they can be made again. */
export const songFiles = filesIn(songs);
export const songUri = (name: string): string => new File(songs, name).uri;
