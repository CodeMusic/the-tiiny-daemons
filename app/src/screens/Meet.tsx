// Meeting a daemon: it, big, until something is said. All words DRAFT.
import { useState, type RefObject } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Daemon } from '../daemons/catalog';
import { themed } from '../theme/use';
import { crisp, Sprite } from './Sprite';

const WORDS = 124; // room for what is written under it

/** As big as there is room for. `picture` is where it is, for the chat to shrink it from. */
export function Meet({ daemon, picture }: { daemon: Daemon, picture: RefObject<View | null> }) {
  const styles = useStyles();
  const [most, setMost] = useState(0);
  return (
    <View style={styles.all} onLayout={({ nativeEvent: { layout } }) => setMost(Math.min(layout.width - 48, layout.height - WORDS))}>
      {most > 0 && (
        <>
          <View ref={picture} style={styles.picture} collapsable={false}><Sprite daemon={daemon} size={crisp(most)} /></View>
          <Text style={styles.name} accessibilityRole="header">{daemon.name}</Text>
          <Text style={styles.about}>the {daemon.category} daemon</Text>
          <Text style={styles.about}>{daemon.types.join(' / ')}</Text>
        </>
      )}
    </View>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  all: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, overflow: 'hidden' },
  picture: { marginBottom: 12 },
  name: { fontFamily: 'Menlo-Bold', fontSize: 30, letterSpacing: 1, color: colour.tint },
  about: { fontSize: 15, color: colour.soft },
}));
