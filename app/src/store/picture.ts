// The profile picture: chosen in iOS's own picker, which shows the app nothing but what is chosen and so needs no permission; made
// small; and kept on this phone. It is never sent anywhere. Only its file name is kept in the settings: where an app's documents are
// changes when it is updated.
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';

const MOST = 400; // pixels, on its shorter side

/** The new picture's file name, or null if none was chosen. */
export async function choosePicture(): Promise<string | null> {
  const { assets } = await launchImageLibraryAsync({ mediaTypes: 'images' });
  const chosen = assets?.[0];
  if (!chosen) return null;
  const { uri, width, height } = chosen;
  const work = ImageManipulator.manipulate(uri);
  if (Math.min(width, height) > MOST) work.resize(width < height ? { width: MOST } : { height: MOST });
  const small = await (await work.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
  const name = `picture-${Date.now()}.jpg`; // a new name each time, or the old one would still be shown
  await new File(small.uri).copy(new File(Paths.document, name));
  for (const left of [small.uri, uri]) forget(new File(left));
  return name;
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
