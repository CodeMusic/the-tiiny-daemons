// A daemon's own song: the button that plays it, and its words as it is sung. All words DRAFT.
import { useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Daemon } from '../daemons/catalog';
import { wordsOf } from '../song/own';
import { themed, useColour } from '../theme/use';
import { playOwn, singer } from '../voice/running';
import { sayable } from '../voice/words';
import { Action } from './Bubble';

/** `onAsk`: it is pressed for longer, to ask for a new song. */
export function SingButton({ daemon, onAsk }: { daemon: Daemon, onAsk?: () => void }) {
  const styles = useStyles();
  const colour = useColour();
  const doing = useSyncExternalStore(singer.subscribe, () => singer.doing(daemon.id));
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={doing ? 'Stop singing' : sayable(`Hear ${daemon.name} sing`)} accessibilityState={{ busy: doing === 'making' }}
      hitSlop={6} onPress={() => playOwn(daemon)} onLongPress={onAsk}
      accessibilityActions={onAsk && [{ name: 'longpress', label: 'Ask for a new song' }]} onAccessibilityAction={onAsk}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <View style={styles.icon}>
        {doing === 'making' && <ActivityIndicator color={colour.tint} />}
        {doing === 'singing' && <View style={styles.stop} />}
        {!doing && <Text style={styles.note} allowFontScaling={false}>{'♪'}</Text>}
      </View>
      <Text style={styles.label} maxFontSizeMultiplier={1.4}>{doing ? 'Stop' : 'Sing'}</Text>
    </Pressable>
  );
}

/** The song's words, the one being sung marked, over the place to type. Only while it is sung. */
export function SongWords({ daemon }: { daemon: Daemon }) {
  const styles = useStyles();
  const doing = useSyncExternalStore(singer.subscribe, () => singer.doing(daemon.id));
  const word = useSyncExternalStore(singer.subscribe, () => singer.word(daemon.id));
  const failed = useSyncExternalStore(singer.subscribe, () => singer.failed(daemon.id));
  if (failed) {
    return (
      <View style={[styles.strip, styles.failed]}>
        <Text style={styles.wrong}>{`${daemon.name}'s song couldn't be played.`}</Text>
        <Action label="OK" onPress={() => singer.stop()} />
      </View>
    );
  }
  if (!doing) return null;
  const words = wordsOf(daemon);
  return (
    <View style={styles.strip}>
      <Text style={styles.words} accessibilityLabel={sayable(words.join(' '))}>
        {words.map((w, i) => (
          <Text key={i}>
            {i > 0 && ' '}
            <Text style={i === word ? styles.sung : i < word && styles.over}>{w}</Text>
          </Text>
        ))}
      </Text>
    </View>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 36, paddingLeft: 10, paddingRight: 14, borderRadius: 18, backgroundColor: colour.fill },
  pressed: { opacity: 0.5 },
  icon: { width: 20, height: 22, alignItems: 'center', justifyContent: 'center' },
  stop: { width: 12, height: 12, borderRadius: 2, backgroundColor: colour.tint },
  note: { fontSize: 19, lineHeight: 22, color: colour.tint },
  label: { fontSize: 15, fontWeight: '600', color: colour.text },
  strip: { paddingHorizontal: 20, paddingVertical: 12, backgroundColor: colour.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  failed: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  wrong: { flex: 1, fontSize: 15, lineHeight: 20, color: colour.text },
  words: { fontSize: 18, lineHeight: 27, textAlign: 'center', color: colour.soft },
  over: { color: colour.text },
  sung: { color: colour.onTint, backgroundColor: colour.tint },
}));
