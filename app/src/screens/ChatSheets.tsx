// The sheets that come up over a chat: the conversations, and the model. All words DRAFT.
import type { ReactNode } from 'react';
import { Alert, FlatList, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import type { Chosen } from '../chat/turns';
import type { Model } from '../net/gateway';
import type { Thread } from '../store/chats';
import { colour } from '../theme/theme';
import { Action } from './Bubble';
import { Small } from './parts';

function Sheet({ title, up, onClose, children }: { title: string, up: boolean, onClose: () => void, children: ReactNode }) {
  return (
    <Modal visible={up} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.sheet}>
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          <Action label="Done" onPress={onClose} />
        </View>
        {children}
      </View>
    </Modal>
  );
}

type ThreadsProps = { up: boolean, threads: Thread[], here: number | null, onOpen: (id: number) => void, onDelete: (id: number) => void, onClose: () => void };

export function ThreadsSheet({ up, threads, here, onOpen, onDelete, onClose }: ThreadsProps) {
  const remove = (t: Thread) => Alert.alert('Delete this conversation?', `“${t.title}” will be gone from this iPhone.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => onDelete(t.id) },
  ]);
  return (
    <Sheet title="Conversations" up={up} onClose={onClose}>
      <FlatList
        data={threads}
        keyExtractor={(t) => String(t.id)}
        contentContainerStyle={styles.list}
        contentInsetAdjustmentBehavior="automatic"
        ListEmptyComponent={<Small>No conversations yet.</Small>}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Pressable style={styles.rowMain} accessibilityRole="button" accessibilityState={{ selected: item.id === here }} onPress={() => onOpen(item.id)}>
              <Text style={[styles.name, item.id === here && styles.here]} numberOfLines={2}>{item.title}</Text>
            </Pressable>
            <Pressable style={styles.rowSide} accessibilityRole="button" accessibilityLabel={`Delete ${item.title}`} onPress={() => remove(item)}>
              <Text style={styles.delete}>Delete</Text>
            </Pressable>
          </View>
        )}
      />
    </Sheet>
  );
}

type ModelProps = {
  up: boolean;
  models: Model[];
  chosen: Chosen;
  away: boolean;
  /** null: this model has no such switch. */
  thinking: boolean | null;
  onThinking: (on: boolean) => void;
  onChoose: (id: string) => void;
  onClose: () => void;
};

export function ModelSheet({ up, models, chosen, away, thinking, onThinking, onChoose, onClose }: ModelProps) {
  const rows = models.map((m) => ({ id: m.id, name: m.display_name || m.id, note: m.id === chosen.id ? '✓' : '' }));
  if (chosen.missing && chosen.id) rows.unshift({ id: chosen.id, name: chosen.name, note: 'Not loaded' });
  return (
    <Sheet title="Model" up={up} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.list} contentInsetAdjustmentBehavior="automatic">
        {away && <Small>Your Tiiny couldn't be asked what is loaded.</Small>}
        {!away && !models.length && <Small>No model that can chat is loaded on your Tiiny.</Small>}
        {rows.map((r) => (
          <Pressable key={r.id} style={[styles.row, styles.pad]} accessibilityRole="button" accessibilityState={{ selected: r.id === chosen.id }} onPress={() => onChoose(r.id)}>
            <Text style={[styles.name, styles.fill]}>{r.name}</Text>
            <Text style={styles.note}>{r.note}</Text>
          </Pressable>
        ))}
        <Small>These are the models loaded on your Tiiny that can chat.</Small>
        {thinking !== null && (
          <>
            <View style={[styles.row, styles.pad]}>
              <Text style={[styles.name, styles.fill]}>Think first</Text>
              <Switch accessibilityLabel="Think first" value={thinking} onValueChange={onThinking} style={styles.middle} />
            </View>
            <Small>Slower, and often better with hard questions.</Small>
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colour.page },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20, paddingBottom: 8 },
  title: { fontSize: 22, fontWeight: '700', color: colour.text },
  list: { padding: 20, paddingTop: 8, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colour.card, borderRadius: 12, minHeight: 50 },
  pad: { paddingHorizontal: 14, gap: 12 },
  rowMain: { flex: 1, paddingLeft: 14, paddingVertical: 12 },
  rowSide: { paddingHorizontal: 14, alignSelf: 'stretch', justifyContent: 'center' },
  fill: { flex: 1 },
  middle: { alignSelf: 'center' },
  name: { fontSize: 17, color: colour.text },
  here: { fontWeight: '600' },
  note: { fontSize: 15, color: colour.soft },
  delete: { fontSize: 15, color: colour.bad },
});
