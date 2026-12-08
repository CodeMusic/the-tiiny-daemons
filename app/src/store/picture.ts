// The profile picture: chosen in iOS's own picker, which shows the app nothing but what is chosen and so needs no permission; made
// small; and kept on this phone. It is never sent anywhere. Only its file name is kept in the settings: where an app's documents are
// changes when it is updated.
import { File, Paths } from 'expo-file-system';
import PhotoPick from '../../modules/photo-pick';

const MOST = 400; // pixels, on its shorter side

/** The new picture's file name, or null if none was chosen. */
export async function choosePicture(): Promise<string | null> {
  if (!PhotoPick) throw new Error('This app was built without its picture picker.');
  const name = `picture-${Date.now()}.jpg`; // a new name each time, or the old one would still be shown
  return (await PhotoPick.pick(new File(Paths.document, name).uri, MOST)) ? name : null;
}

export const pictureUri = (name: string): string => new File(Paths.document, name).uri;

export function deletePicture(name: string): void {
  if (name) forget(new File(Paths.document, name));
}

function forget(file: File): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // it stays, and nothing uses it
  }
}
