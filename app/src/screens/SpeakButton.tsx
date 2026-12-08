import { useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { themed, useColour } from '../theme/use';
import type { Doing } from '../voice/speak';
import { speaker } from '../voice/running';

/** What is being done about speaking this message. */
export const useSpeaking = (id: number): Doing | null => useSyncExternalStore(speaker.subscribe, () => speaker.doing(id));

/** How it was spoken, if that is to be said. */
export const useSpokenNote = (id: number | undefined): string | null => useSyncExternalStore(speaker.subscribe, () => (id === undefined ? null : speaker.note(id)));

// DRAFT words.
export const SPEAK = 'Speak';
export const STOP = 'Stop speaking';

/** A loudspeaker: beside what a daemon says. */
export function SpeakButton({ id, onPress }: { id: number, onPress: () => void }) {
  const styles = useStyles();
  const colour = useColour();
  const doing = useSpeaking(id);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={doing ? STOP : SPEAK} accessibilityState={{ busy: doing === 'making' }} hitSlop={6} onPress={onPress} style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      {doing === 'making' && <ActivityIndicator color={colour.tint} />}
      {doing === 'speaking' && <View style={styles.stop} />}
      {!doing && (
        <View style={styles.icon}>
          <View style={styles.box} />
          <View style={styles.cone} />
          <View style={[styles.wave, styles.near]} />
          <View style={[styles.wave, styles.far]} />
        </View>
      )}
    </Pressable>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  button: { width: 36, height: 40, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  stop: { width: 14, height: 14, borderRadius: 3, backgroundColor: colour.tint },
  icon: { width: 24, height: 20 },
  box: { position: 'absolute', left: 1, top: 6, width: 6, height: 8, borderRadius: 1, backgroundColor: colour.tint },
  cone: { position: 'absolute', left: 4, top: 2, width: 0, height: 0, borderTopWidth: 8, borderBottomWidth: 8, borderRightWidth: 8, borderTopColor: 'transparent', borderBottomColor: 'transparent', borderRightColor: colour.tint },
  wave: { position: 'absolute', borderWidth: 1.75, borderColor: 'transparent', borderRightColor: colour.tint },
  near: { left: 8, top: 5.5, width: 9, height: 9, borderRadius: 4.5 },
  far: { left: 6, top: 2, width: 16, height: 16, borderRadius: 8 },
}));
