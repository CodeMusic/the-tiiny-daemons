// The box a person types in. What is in it is nobody else's to set, so what it sends is always what a person typed: `Typed`, which is
// what a command needs (commands/run.ts). Keep it so: nothing may put words here. All words DRAFT.
import { useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { Drafts } from '../commands/drafts';
import type { Typed } from '../commands/run';
import { themed, useColour } from '../theme/use';

// Whichever screens are up: a box goes when another daemon is chosen, or the mode is changed.
const drafts = new Drafts();

type Props = {
  /** A name for the conversation it is in now. What is typed is kept by it. */
  at: () => string;
  answering: boolean;
  /** What the empty box says. */
  hint?: string;
  /** Send was pressed. Whether the words went: until then, they stay in the box. */
  onSend: (words: Typed) => Promise<boolean>;
  onStop: () => void;
};

export function Composer({ at, answering, hint = 'Message', onSend, onStop }: Props) {
  const styles = useStyles();
  const colour = useColour();
  const place = at();
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.get(place));
  const [sending, setSending] = useState(false);
  const { fontScale } = useWindowDimensions();
  const words = draft.trim() as Typed;
  const send = async () => {
    setSending(true);
    try {
      if (await onSend(words)) drafts.sent(place, words, at());
    } finally {
      setSending(false);
    }
  };
  return (
    <View style={styles.foot}>
      <TextInput
        style={[styles.input, !draft && { height: Math.ceil(22 * fontScale) + 18 }]} // emptied, iOS leaves it as tall as it was
        accessibilityLabel="Message" placeholder={hint} placeholderTextColor={colour.faint}
        value={draft} onChangeText={(text) => drafts.set(place, text)} multiline selectionColor={colour.tint}
      />
      {answering
        ? <Round label="Stop" mark={'■'} onPress={onStop} />
        : <Round label="Send" mark={'↑'} off={!words || sending} onPress={send} />}
    </View>
  );
}

function Round({ label, mark, off, onPress }: { label: string, mark: string, off?: boolean, onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!off }} disabled={off} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [styles.round, (pressed || off) && styles.faded]}
    >
      <Text style={styles.mark} allowFontScaling={false}>{mark}</Text>
    </Pressable>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  foot: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colour.page,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line,
  },
  input: { flex: 1, maxHeight: 130, backgroundColor: colour.card, color: colour.text, fontSize: 17, borderRadius: 20, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9 },
  round: { width: 36, height: 36, borderRadius: 18, marginBottom: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colour.tint },
  faded: { opacity: 0.4 },
  mark: { fontSize: 18, fontWeight: '700', color: colour.onTint },
}));
