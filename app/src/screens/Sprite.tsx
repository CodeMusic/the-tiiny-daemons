import { Image, PixelRatio, type ViewProps } from 'react-native';

import { SPRITES } from '../../data/sprites';
import { Pixels } from '../../modules/pixels';
import type { Daemon } from '../daemons/catalog';
import { useColour } from '../theme/use';

const SIDE = 64; // a sprite's own pixels

/** The biggest size no bigger than this at which each of a sprite's pixels is the same whole number of the screen's. */
export const crisp = (most: number): number => {
  const dots = PixelRatio.get();
  return (Math.max(1, Math.floor((most * dots) / SIDE)) * SIDE) / dots;
};

/** Its picture, sharp. `size` is one that `crisp` gave. */
export function Sprite({ daemon, size, style, ...rest }: { daemon: Daemon, size: number } & ViewProps) {
  const { stage } = useColour();
  const look = { width: size, height: size, borderRadius: Math.min(size / 5, 24), backgroundColor: stage };
  return <Pixels uri={Image.resolveAssetSource(SPRITES[daemon.id]).uri} style={[look, style]} {...rest} />;
}
