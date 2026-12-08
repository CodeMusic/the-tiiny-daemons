// The colours in use now, wherever they are wanted: the system's own in regular mode, a theme (theme.ts) in DAEMONS mode.
import { createContext, use, useEffect, useMemo, type ReactNode } from 'react';
import { Appearance, PlatformColor, useColorScheme, type ColorValue } from 'react-native';

import { daemonOf } from '../daemons/catalog';
import type { Settings } from '../store/settings';
import { themeFor, type Colour } from './theme';

export type Colours = Record<Colour, ColorValue>;

/** These turn with light and dark by themselves. */
const SYSTEM: Colours = {
  page: PlatformColor('systemGroupedBackground'),
  card: PlatformColor('secondarySystemGroupedBackground'),
  fill: PlatformColor('tertiarySystemFill'),
  text: PlatformColor('label'),
  soft: PlatformColor('secondaryLabel'),
  faint: PlatformColor('placeholderText'),
  line: PlatformColor('separator'),
  stage: PlatformColor('secondarySystemGroupedBackground'),
  tint: PlatformColor('systemBlue'),
  onTint: 'white',
  on: PlatformColor('systemGreen'), // a switch
  good: PlatformColor('systemGreen'),
  warn: PlatformColor('systemOrange'),
  bad: PlatformColor('systemRed'),
  mine: PlatformColor('systemBlue'),
  mineText: 'white',
  theirs: PlatformColor('secondarySystemGroupedBackground'),
  theirsText: PlatformColor('label'),
};

const Here = createContext<Colours>(SYSTEM);

export const useColour = (): Colours => use(Here);

/** Styles made of the colours in use: a hook, made once for each lot of colours. */
export function themed<S>(make: (colour: Colours) => S): () => S {
  const made = new WeakMap<Colours, S>();
  return () => {
    const colour = useColour();
    const styles = made.get(colour) ?? make(colour);
    made.set(colour, styles);
    return styles;
  };
}

export function Themed({ settings: { daemons, daemon: id }, children }: { settings: Settings, children: ReactNode }) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const daemon = daemons ? daemonOf(id) : null;
  const plain = daemons && !daemon;
  // The plain theme is dark whatever the phone is, so what iOS draws (the keyboard, the clock, a question) has to be too.
  useEffect(() => Appearance.setColorScheme(plain ? 'dark' : 'unspecified'), [plain]);
  const colours = useMemo(() => (daemons ? themeFor(daemon, scheme) : SYSTEM), [daemons, daemon, scheme]);
  return <Here value={colours}>{children}</Here>;
}
