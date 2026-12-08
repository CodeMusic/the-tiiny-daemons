// A picture enlarged by repeating its pixels, never smoothed (PixelsModule.swift).
import { requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

export const Pixels = requireNativeView<{ uri: string } & ViewProps>('Pixels');
