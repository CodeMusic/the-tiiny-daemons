// The sheets that come up over a chat: the conversations, and the model. All words DRAFT.
import { Alert, FlatList, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { thinkers, type Chosen } from '../chat/turns';
import type { Model } from '../net/gateway';
import type { Thread } from '../store/chats';
import { themed, useColour } from '../theme/use';
import { Small } from './parts';
import { Sheet } from './Sheet';

type ThreadsProps = { up: boolean, threads: Thread[], here: number | null, onOpen: (id: number) => void, onDelete: (id: number) => void, onClose: () => void };

export function ThreadsSheet({ up, threads, here, onOpen, onDelete, onClose }: ThreadsProps) {
  const styles = useStyles();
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

type ButtonProps = { chosen: Chosen, thinking: boolean | null, end?: boolean, onPress: () => void };

/** The model's name, which opens its sheet. */
export function ModelButton({ chosen, thinking, end, onPress }: ButtonProps) {
  const styles = useStyles();
  return (
    <Pressable style={[styles.model, end && styles.end]} accessibilityRole="button" accessibilityLabel={`Model: ${chosen.name || 'none'}`} onPress={onPress}>
      <Text style={[styles.modelName, end && styles.small]} numberOfLines={1} maxFontSizeMultiplier={end ? 1.15 : 1.4}>{chosen.name || 'Model'} {'▾'}</Text>
      {thinking && <Text style={styles.modelNote} maxFontSizeMultiplier={1.4}>thinks first</Text>}
    </Pressable>
  );
}

export function ModelMissing({ chosen, onPress }: { chosen: Chosen, onPress: () => void }) {
  const styles = useStyles();
  if (!chosen.missing) return null;
  return (
    <Pressable style={styles.missing} accessibilityRole="button" onPress={onPress}>
      <Text style={styles.missingText}>
        {chosen.id ? `${chosen.name} isn't loaded on your Tiiny now. Choose another model.` : 'No model that can chat is loaded on your Tiiny.'}
      </Text>
    </Pressable>
  );
}

type ModelProps = {
  up: boolean;
  /** Null: not known yet. */
  models: Model[] | null;
  chosen: Chosen;
  away: boolean;
  /** null: this model has no such switch. */
  thinking: boolean | null;
  think: (on: boolean) => void;
  choose: (id: string) => void;
  onClose: () => void;
};

export function ModelSheet({ up, models: all, chosen, away, thinking, think, choose, onClose }: ModelProps) {
  const styles = useStyles();
  const colour = useColour();
  const models = thinkers(all ?? []);
  const rows = models.map((m) => ({ id: m.id, name: m.display_name || m.id, note: m.id === chosen.id ? '✓' : '' }));
  if (chosen.missing && chosen.id) rows.unshift({ id: chosen.id, name: chosen.name, note: 'Not loaded' });
  return (
    <Sheet title="Model" up={up} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.list} contentInsetAdjustmentBehavior="automatic">
        {away && <Small>Your Tiiny couldn't be asked what is loaded.</Small>}
        {!away && !models.length && <Small>No model that can chat is loaded on your Tiiny.</Small>}
        {rows.map((r) => (
          <Pressable key={r.id} style={[styles.row, styles.pad]} accessibilityRole="button" accessibilityState={{ selected: r.id === chosen.id }} onPress={() => { choose(r.id); onClose(); }}>
            <Text style={[styles.name, styles.fill]}>{r.name}</Text>
            <Text style={styles.note}>{r.note}</Text>
          </Pressable>
        ))}
        <Small>These are the models loaded on your Tiiny that can chat.</Small>
        {thinking !== null && (
          <>
            <View style={[styles.row, styles.pad]}>
              <Text style={[styles.name, styles.fill]}>Think first</Text>
              <Switch accessibilityLabel="Think first" trackColor={{ true: colour.on }} value={thinking} onValueChange={think} style={styles.middle} />
            </View>
            <Small>Slower, and often better with hard questions.</Small>
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  model: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  end: { alignItems: 'flex-end' },
  modelName: { fontSize: 17, fontWeight: '600', color: colour.text },
  small: { fontSize: 15, fontWeight: '400', color: colour.soft },
  modelNote: { fontSize: 12, color: colour.soft },
  missing: { paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colour.card, borderLeftWidth: 4, borderLeftColor: colour.warn },
  missingText: { fontSize: 15, lineHeight: 20, color: colour.text },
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
}));
