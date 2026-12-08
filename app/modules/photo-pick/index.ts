// One photo, picked in iOS's own picker and written small to a file (PhotoPickModule.swift). Null where the app was built without it.
import { requireOptionalNativeModule } from 'expo';

/** Writes a JPEG no more than `most` pixels on its shorter side to the file at `to`. False if none was picked. */
export type PhotoPick = { pick(to: string, most: number): Promise<boolean> };

export default requireOptionalNativeModule<PhotoPick>('PhotoPick');
