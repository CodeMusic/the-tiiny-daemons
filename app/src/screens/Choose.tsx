// Choosing a daemon: all of them, by name or by type. All words DRAFT.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { search, TYPES, type Daemon } from '../daemons/catalog';
import { themed, useColour } from '../theme/use';
import { Action } from './Bubble';
import { Small, Title } from './parts';
import { crisp, Sprite } from './Sprite';

const ACROSS = 3;
const PICTURE = crisp(90);

/** `chosen` is the one being talked with now, to go back to. */
export function Choose({ chosen, onChoose }: { chosen: Daemon | null, onChoose: (daemon: Daemon) => void }) {
  const styles = useStyles();
  const colour = useColour();
  const [words, setWords] = useState('');
  const [type, setType] = useState<string | null>(null);
  const { top } = useSafeAreaInsets();
  const shown = useMemo(() => search(words, type), [words, type]);
  const list = useRef<FlatList<Daemon>>(null);
  useEffect(() => { list.current?.scrollToOffset({ offset: 0, animated: false }); }, [shown]); // what fits best is at the top
  const choose = useCallback((daemon: Daemon) => {
    Keyboard.dismiss();
    onChoose(daemon);
  }, [onChoose]);

  return (
    <View style={[styles.all, { paddingTop: top + 12 }]}>
      <View style={styles.head}>
        <View style={styles.title}><Title>Choose a daemon</Title></View>
        {chosen && <Action label="Back" name={`Back to ${chosen.name}`} onPress={() => choose(chosen)} />}
      </View>
      <TextInput
        style={styles.search} accessibilityLabel="Search daemons" placeholder="Search" placeholderTextColor={colour.faint} selectionColor={colour.tint} value={words} onChangeText={setWords}
        autoCapitalize="characters" autoCorrect={false} spellCheck={false} clearButtonMode="while-editing" returnKeyType="search"
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.types} contentContainerStyle={styles.typesIn} keyboardShouldPersistTaps="handled">
        {[null, ...TYPES].map((t) => (
          <Pressable key={t} accessibilityRole="button" accessibilityState={{ selected: t === type }} onPress={() => setType(t)} style={[styles.type, t === type && styles.on]}>
            <Text style={[styles.typeText, t === type && styles.onText]}>{t ?? 'All'}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <FlatList
        ref={list}
        data={shown}
        keyExtractor={(d) => String(d.id)}
        numColumns={ACROSS}
        columnWrapperStyle={styles.row}
        renderItem={({ item }) => <Cell daemon={item} chosen={item === chosen} onChoose={choose} />}
        contentContainerStyle={styles.list}
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        initialNumToRender={6}
        ListEmptyComponent={<Small>No daemon fits that.</Small>}
      />
    </View>
  );
}

const Cell = memo(function Cell({ daemon, chosen, onChoose }: { daemon: Daemon, chosen: boolean, onChoose: (daemon: Daemon) => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={`${daemon.name}, ${daemon.types.join(' and ')}`} accessibilityState={{ selected: chosen }}
      onPress={() => onChoose(daemon)} style={({ pressed }) => [styles.cell, chosen && styles.chosen, pressed && styles.pressed]}
    >
      <Sprite daemon={daemon} size={PICTURE} />
      <Text style={styles.name} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.1}>{daemon.name}</Text>
    </Pressable>
  );
});

const useStyles = themed((colour) => StyleSheet.create({
  all: { flex: 1, backgroundColor: colour.page },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingBottom: 12 },
  title: { flex: 1 },
  search: { marginHorizontal: 20, backgroundColor: colour.card, color: colour.text, fontSize: 17, minHeight: 44, paddingHorizontal: 14, borderRadius: 12 },
  types: { flexGrow: 0, flexShrink: 0 },
  typesIn: { paddingHorizontal: 20, paddingVertical: 10, gap: 8 },
  type: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 18, backgroundColor: colour.card },
  on: { backgroundColor: colour.tint },
  typeText: { fontSize: 15, color: colour.text },
  onText: { color: colour.onTint, fontWeight: '600' },
  list: { paddingHorizontal: 16, paddingBottom: 16, gap: 8 },
  row: { gap: 8 },
  cell: { flexBasis: 0, flexGrow: 1, maxWidth: '32%', alignItems: 'center', gap: 4, padding: 8, borderRadius: 14, borderWidth: 2, borderColor: 'transparent', backgroundColor: colour.card },
  chosen: { borderColor: colour.tint },
  pressed: { opacity: 0.5 },
  name: { fontFamily: 'Menlo-Bold', fontSize: 13, color: colour.text },
}));
