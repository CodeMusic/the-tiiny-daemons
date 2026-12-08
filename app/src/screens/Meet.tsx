// Meeting a daemon: it, big, until something is said. All words DRAFT.
import { useState, type RefObject } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import type { Daemon } from '../daemons/catalog';
import { themed } from '../theme/use';
import { SingButton, SongWords } from './Song';
import { crisp, Sprite } from './Sprite';

const UNDER = 107; // room for what is under it, and
const LINES = 73; // for its words, at their usual size
const BIGGEST = 2; // times that, at most: they are a title, and there is a picture to see
const SONG = 106; // and for three lines of a song, kept so that nothing moves as it begins; except over the keyboard, where there isn't any
const ROOMY = 460;
const LEAST = 40; // smaller is no picture

/** As big as there is room for. `picture` is where it is, for the chat to shrink it from. */
export function Meet({ daemon, picture }: { daemon: Daemon, picture: RefObject<View | null> }) {
  const styles = useStyles();
  const [most, setMost] = useState<number | null>(null);
  const [roomy, setRoomy] = useState(true);
  const { fontScale } = useWindowDimensions();
  const words = { maxFontSizeMultiplier: BIGGEST };
  const under = UNDER + LINES * Math.min(fontScale, BIGGEST);
  return (
    <View style={styles.all} onLayout={({ nativeEvent: { layout } }) => setRoomy(layout.height >= ROOMY)}>
      <ScrollView
        style={styles.scroll} contentContainerStyle={styles.it} alwaysBounceVertical={false} keyboardShouldPersistTaps="handled"
        onLayout={({ nativeEvent: { layout } }) => setMost(Math.min(layout.width - 48, layout.height - under))}
      >
        {most !== null && (
          <>
            {most >= LEAST && <View ref={picture} style={styles.picture} collapsable={false}><Sprite daemon={daemon} size={crisp(most)} /></View>}
            <Text style={styles.name} accessibilityRole="header" numberOfLines={1} adjustsFontSizeToFit {...words}>{daemon.name}</Text>
            <Text style={styles.about} {...words}>the {daemon.category} daemon</Text>
            <Text style={styles.about} {...words}>{daemon.types.join(' / ')}</Text>
            <View style={styles.sing}><SingButton daemon={daemon} /></View>
          </>
        )}
      </ScrollView>
      <View style={roomy && styles.song}><SongWords daemon={daemon} /></View>
    </View>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  all: { flex: 1 },
  scroll: { flex: 1 },
  it: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: 20 },
  picture: { marginBottom: 12 },
  name: { fontFamily: 'Menlo-Bold', fontSize: 30, letterSpacing: 1, color: colour.tint },
  song: { minHeight: SONG, justifyContent: 'flex-end' },
  sing: { marginTop: 14 },
  about: { fontSize: 15, textAlign: 'center', color: colour.soft },
}));
