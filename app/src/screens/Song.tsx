// A daemon's own song: the button that plays it, and its words as it is sung. All words DRAFT.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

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
      <Text style={styles.label} maxFontSizeMultiplier={onAsk ? 1.15 : 1.4}>{doing ? 'Stop' : 'Sing'}</Text>
    </Pressable>
  );
}

const MOST = 0.28; // of the screen's height

/** The song's words, the one being sung marked, over the place to type. Only while it is sung. */
export function SongWords({ daemon }: { daemon: Daemon }) {
  const styles = useStyles();
  const doing = useSyncExternalStore(singer.subscribe, () => singer.doing(daemon.id));
  const word = useSyncExternalStore(singer.subscribe, () => singer.word(daemon.id));
  const failed = useSyncExternalStore(singer.subscribe, () => singer.failed(daemon.id));
  const { height } = useWindowDimensions();
  const list = useRef<ScrollView>(null);
  const size = useRef({ all: 0, seen: 0 }).current;
  const part = word / Math.max(1, wordsOf(daemon).length);
  useEffect(() => { // with big letters they are longer than there is room for: the one sung stays about the middle
    if (size.all > size.seen) list.current?.scrollTo({ y: Math.min(size.all - size.seen, Math.max(0, part * size.all - size.seen / 2)) });
  }, [part, size]);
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
    <ScrollView
      ref={list} style={[styles.song, { maxHeight: height * MOST }]} contentContainerStyle={styles.in}
      onLayout={({ nativeEvent: { layout } }) => { size.seen = layout.height; }} onContentSizeChange={(_, all) => { size.all = all; }}
    >
      <Text style={styles.words} accessibilityLabel={sayable(words.join(' '))}>
        {words.map((w, i) => (
          <Text key={i}>
            {i > 0 && ' '}
            <Text style={i === word ? styles.sung : i < word && styles.over}>{w}</Text>
          </Text>
        ))}
      </Text>
    </ScrollView>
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
  song: { flexGrow: 0, flexShrink: 0, backgroundColor: colour.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  in: { paddingHorizontal: 20, paddingVertical: 12 },
  failed: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  wrong: { flex: 1, fontSize: 15, lineHeight: 20, color: colour.text },
  words: { fontSize: 18, lineHeight: 27, textAlign: 'center', color: colour.soft },
  over: { color: colour.text },
  sung: { color: colour.onTint, backgroundColor: colour.tint },
}));
