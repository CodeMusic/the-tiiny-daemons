// Says "cut" when something takes the sound away from this app: a call, Siri, or headphones taken out (SoundCutModule.swift). Null where the
// app was built without it.
import { requireOptionalNativeModule } from 'expo';

export type SoundCut = { addListener(event: 'cut', heard: () => void): { remove(): void } };

export default requireOptionalNativeModule<SoundCut>('SoundCut');
