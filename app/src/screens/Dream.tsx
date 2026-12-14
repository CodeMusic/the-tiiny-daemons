// T-831 (the dreams plan, Task 9): what a daemon dreamt last on the Tiiny, behind a moon in its head. Shown, never spoken. All words DRAFT.
import { useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import type { Daemon } from '../daemons/catalog';
import { dreams, minds } from '../store/db';
import { themed } from '../theme/use';
import { Page, Small, Title, Words } from './parts';
import { Sheet } from './Sheet';

const SAID = { vivid: 'after a long, deep sleep', quiet: 'after a quiet night', broken: 'after a short, restless night' } as const;

/** Nothing until it has dreamt here; then a moon that shows the dream. */
export function DreamButton({ daemon }: { daemon: Daemon }) {
  const styles = useStyles();
  useSyncExternalStore(minds.subscribe, minds.rounds); // a dream's waking moves its mind: look again then
  const [up, setUp] = useState(false);
  const kept = dreams.last(daemon.id);
  if (!kept) return null;
  const { dream, signature } = kept;
  const day = new Date(dream.to).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  return (
    <>
      <Pressable style={({ pressed }) => [styles.moon, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`What ${daemon.name} dreamt`} hitSlop={6} onPress={() => setUp(true)}>
        <Text style={styles.icon} maxFontSizeMultiplier={1.15}>🌙</Text>
      </Pressable>
      <Sheet title={`${daemon.name} dreamt`} up={up} onClose={() => setUp(false)}>
        <Page>
          <Title>{signature.title}</Title>
          <Small>{`${day}, ${SAID[dream.quality]}`}</Small>
          <Words>{dream.text}</Words>
        </Page>
      </Sheet>
    </>
  );
}

const useStyles = themed(() => StyleSheet.create({
  moon: { minHeight: 44, justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  icon: { fontSize: 20 },
}));
