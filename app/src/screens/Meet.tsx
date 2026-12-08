// Meeting a daemon: it, big, until something is said. All words DRAFT.
import { useState, type RefObject } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Daemon } from '../daemons/catalog';
import { themed } from '../theme/use';
import { SingButton, SongWords } from './Song';
import { crisp, Sprite } from './Sprite';

const UNDER = 180; // room for what is under it
const SONG = 106; // and for three lines of a song, kept so that nothing moves as it begins; except over the keyboard, where there isn't any
const ROOMY = 460;
const LEAST = 40; // smaller is no picture

/** As big as there is room for. `picture` is where it is, for the chat to shrink it from. */
export function Meet({ daemon, picture }: { daemon: Daemon, picture: RefObject<View | null> }) {
  const styles = useStyles();
  const [most, setMost] = useState<number | null>(null);
  const [roomy, setRoomy] = useState(true);
  return (
    <View style={styles.all} onLayout={({ nativeEvent: { layout } }) => setRoomy(layout.height >= ROOMY)}>
      <View style={styles.it} onLayout={({ nativeEvent: { layout } }) => setMost(Math.min(layout.width - 48, layout.height - UNDER))}>
        {most !== null && (
          <>
            {most >= LEAST && <View ref={picture} style={styles.picture} collapsable={false}><Sprite daemon={daemon} size={crisp(most)} /></View>}
            <Text style={styles.name} accessibilityRole="header">{daemon.name}</Text>
            <Text style={styles.about}>the {daemon.category} daemon</Text>
            <Text style={styles.about}>{daemon.types.join(' / ')}</Text>
            <View style={styles.sing}><SingButton daemon={daemon} /></View>
          </>
        )}
      </View>
      <View style={roomy && styles.song}><SongWords daemon={daemon} /></View>
    </View>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  all: { flex: 1 },
  it: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, overflow: 'hidden' },
  picture: { marginBottom: 12 },
  name: { fontFamily: 'Menlo-Bold', fontSize: 30, letterSpacing: 1, color: colour.tint },
  song: { minHeight: SONG, justifyContent: 'flex-end' },
  sing: { marginTop: 14 },
  about: { fontSize: 15, color: colour.soft },
}));
