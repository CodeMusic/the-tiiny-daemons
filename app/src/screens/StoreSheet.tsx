// The store: about a hundred models, fetched when it is opened. All words DRAFT.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Gateway, Model } from '../net/gateway';
import { whyNot } from '../tiiny/actions';
import { aboutModel, comingWords, inStore, KINDS, slim, stateIn, type Kind, type Offer } from '../tiiny/models';
import { themed, useColour } from '../theme/use';
import type { Progress } from '../voice/download';
import { Action } from './Bubble';
import { Notice, Small } from './parts';
import { Sheet } from './Sheet';

type Props = {
  gateway: Gateway;
  /** What is on the Tiiny now. */
  models: Model[] | null;
  /** Those downloading, some perhaps not yet in `models`. */
  ids: string[];
  progress: Record<string, Progress>;
  busy: Record<string, string>;
  owner: boolean;
  off: boolean;
  onDownload: (o: Offer) => void;
  onCancel: (id: string, name: string) => void;
};

export function StoreSheet({ up, onClose, ...store }: Props & { up: boolean, onClose: () => void }) {
  return <Sheet title="Store" up={up} onClose={onClose}><Store {...store} /></Sheet>;
}

function Store({ gateway, models, ids, progress, busy, owner, off, onDownload, onCancel }: Props) {
  const styles = useStyles();
  const colour = useColour();
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [words, setWords] = useState('');
  const [kind, setKind] = useState<Kind | 'All'>('All');

  const fetchIt = useCallback(() => {
    setWrong(null);
    gateway.store().then((rows) => setOffers(slim(rows)), (e) => setWrong(whyNot(e)));
  }, [gateway]);
  useEffect(fetchIt, [fetchIt]);

  // The newest of each, behind functions that stay the same, so that only rows that changed are drawn again.
  const latest = useRef({ onDownload, onCancel });
  useEffect(() => { latest.current = { onDownload, onCancel }; });
  const download = useCallback((o: Offer) => latest.current.onDownload(o), []);
  const cancel = useCallback((o: Offer) => latest.current.onCancel(o.id, o.name), []);

  const shown = useMemo(() => inStore(offers ?? [], words, kind), [offers, words, kind]);
  const kinds = useMemo(() => KINDS.filter((k) => offers?.some((o) => o.kind === k)), [offers]);

  const noteOn = (o: Offer): { note: string, can: 'download' | 'cancel' | null } => {
    if (busy[o.id]) return { note: `${busy[o.id]}…`, can: null };
    const state = stateIn(models ?? [], o.id);
    if (state === 'coming') return { note: comingWords(progress[o.id]), can: 'cancel' };
    if (state === 'loaded') return { note: 'Loaded', can: null };
    if (state === 'absent' || state === 'failed') return ids.includes(o.id) ? { note: 'Starting…', can: null } : { note: '', can: 'download' };
    return { note: 'On your Tiiny', can: null };
  };

  return (
    <>
      <TextInput
        style={styles.search} accessibilityLabel="Search the store" placeholder="Search" placeholderTextColor={colour.faint} value={words} onChangeText={setWords}
        autoCapitalize="none" autoCorrect={false} clearButtonMode="while-editing" returnKeyType="search"
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.kinds} contentContainerStyle={styles.kindsIn} keyboardShouldPersistTaps="handled">
        {(['All', ...kinds] as const).map((k) => (
          <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: k === kind }} onPress={() => setKind(k)} style={[styles.kind, k === kind && styles.chosen]}>
            <Text style={[styles.kindText, k === kind && styles.chosenText]}>{k}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {wrong && (
        <View style={styles.wrong}>
          <Notice title="The store couldn't be opened" tone="warn">{wrong}</Notice>
          <Action label="Try again" onPress={fetchIt} />
        </View>
      )}
      {!offers && !wrong && <ActivityIndicator accessibilityLabel="Opening the store" />}
      <FlatList
        data={shown}
        keyExtractor={(o) => o.id}
        renderItem={({ item }) => {
          const { note, can } = noteOn(item);
          return <Row offer={item} note={note} can={owner ? can : null} off={off} onDownload={download} onCancel={cancel} />;
        }}
        contentContainerStyle={styles.list}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        ListHeaderComponent={off && owner ? <Small>Your Tiiny can't be reached, so nothing can be downloaded now.</Small> : null}
        ListEmptyComponent={offers ? <Small>Nothing in the store fits that.</Small> : null}
      />
    </>
  );
}

type RowProps = { offer: Offer, note: string, can: 'download' | 'cancel' | null, off: boolean, onDownload: (o: Offer) => void, onCancel: (o: Offer) => void };

const Row = memo(function Row({ offer, note, can, off, onDownload, onCancel }: RowProps) {
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <View style={styles.words}>
        <Text style={styles.name}>{offer.name}</Text>
        <Text style={styles.soft}>{aboutModel(offer.kind, offer.size, offer.npu_usage)}</Text>
        {!!note && <Text style={can || note.endsWith('…') ? styles.soft : styles.note}>{note}</Text>}
      </View>
      {can === 'download' && <Action label="Download" name={`Download ${offer.name}`} off={off} onPress={() => onDownload(offer)} />}
      {can === 'cancel' && <Action label="Stop" name={`Stop downloading ${offer.name}`} off={off} onPress={() => onCancel(offer)} />}
    </View>
  );
});

const useStyles = themed((colour) => StyleSheet.create({
  search: { marginHorizontal: 20, backgroundColor: colour.card, color: colour.text, fontSize: 17, minHeight: 44, paddingHorizontal: 14, borderRadius: 12 },
  kinds: { flexGrow: 0, flexShrink: 0 },
  kindsIn: { paddingHorizontal: 20, paddingVertical: 10, gap: 8 },
  kind: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 18, backgroundColor: colour.card },
  chosen: { backgroundColor: colour.tint },
  kindText: { fontSize: 15, color: colour.text },
  chosenText: { color: colour.onTint, fontWeight: '600' },
  wrong: { paddingHorizontal: 20, gap: 8 },
  list: { paddingHorizontal: 20, paddingBottom: 20, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colour.card, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  words: { flex: 1, gap: 2 },
  name: { fontSize: 17, color: colour.text },
  soft: { fontSize: 15, color: colour.soft },
  note: { fontSize: 15, color: colour.good },
}));
