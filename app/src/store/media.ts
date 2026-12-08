// Pictures, sounds and videos that commands sent, in a folder of the app's own. Only a file's name is kept in the database: where an
// app's documents are changes when it is updated.
import { Directory, File, FileMode, Paths } from 'expo-file-system';

import type { Files } from '../commands/runs';

const folder = new Directory(Paths.document, 'commands');

export const media: Files = {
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

export const mediaUri = (name: string): string => new File(folder, name).uri;
