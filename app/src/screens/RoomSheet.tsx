// There may be no room on the NPU for a model. What to unload for it, if anything, is the person's to say. All words DRAFT.
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { nameOf } from '../chat/turns';
import type { Model, Npu } from '../net/gateway';
import { answering } from '../tiiny/actions';
import { themed } from '../theme/use';
import { roomFor } from '../voice/download';
import { Action } from './Bubble';
import { Button, Section, Words } from './parts';
import { Sheet } from './Sheet';

type Props = {
  /** The model that room is wanted for; null: none. */
  id: string | null;
  npu: Npu | null;
  models: Model[];
  busy: Record<string, string>;
  off: boolean;
  onUnload: (id: string) => void;
  onLoad: (id: string) => void;
  onClose: () => void;
};

export function RoomSheet({ id, npu, models, busy, off, onUnload, onLoad, onClose }: Props) {
  const styles = useStyles();
  const model: Pick<Model, 'id' | 'npu_usage'> = models.find((m) => m.id === id) ?? { id: id ?? '' };
  const { fits, loaded } = roomFor(npu ?? {}, model, models);
  const name = nameOf(models, model.id);
  const share = (m: Pick<Model, 'npu_usage'>) => (m.npu_usage === undefined ? 'Share not known' : `${m.npu_usage}% of the NPU`);
  const needs = model.npu_usage === undefined ? '' : ` It needs ${model.npu_usage}% of the NPU.`;
  const says = fits ? `There is room for ${name} now.` : `${name} may not fit.${needs}${loaded.length ? ' Unload something first, or try anyway.' : ''}`;
  return (
    <Sheet title="Make room" up={id !== null} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.inside} contentInsetAdjustmentBehavior="automatic">
        <Words>{says}</Words>
        {loaded.length > 0 && (
          <Section title="Loaded now">
            {loaded.map((m, i) => (
              <View key={m.id} style={[styles.row, i > 0 && styles.line]}>
                <View style={styles.words}>
                  <Text style={styles.name}>{nameOf(models, m.id)}</Text>
                  <Text style={styles.soft}>{share(m)}{npu && answering(npu, m.id) ? ' · answering now' : ''}</Text>
                </View>
                {busy[m.id]
                  ? <Text style={styles.soft}>{busy[m.id]}…</Text>
                  : <Action label="Unload" name={`Unload ${nameOf(models, m.id)}`} off={off} onPress={() => onUnload(m.id)} />}
              </View>
            ))}
          </Section>
        )}
        <Button plain={!fits} label={fits ? `Load ${name}` : 'Load it anyway'} disabled={off} onPress={() => onLoad(model.id)} />
      </ScrollView>
    </Sheet>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  inside: { padding: 20, paddingTop: 8, gap: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  words: { flex: 1, gap: 2 },
  name: { fontSize: 17, color: colour.text },
  soft: { fontSize: 15, color: colour.soft },
}));
