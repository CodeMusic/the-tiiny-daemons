import { PlatformColor } from 'react-native';

/** The system's own colours, which turn with light and dark by themselves. */
export const colour = {
  page: PlatformColor('systemGroupedBackground'),
  card: PlatformColor('secondarySystemGroupedBackground'),
  fill: PlatformColor('tertiarySystemFill'),
  text: PlatformColor('label'),
  soft: PlatformColor('secondaryLabel'),
  faint: PlatformColor('placeholderText'),
  line: PlatformColor('separator'),
  tint: PlatformColor('systemBlue'),
  onTint: 'white',
  good: PlatformColor('systemGreen'),
  warn: PlatformColor('systemOrange'),
  bad: PlatformColor('systemRed'),
};
