import type { ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type TextInputProps } from 'react-native';

import { themed, useColour } from '../theme/use';

export function Page({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.inside}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <Text style={styles.title} maxFontSizeMultiplier={1.5} accessibilityRole="header">{children}</Text>;
}

export function Words({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <Text style={styles.words}>{children}</Text>;
}

export function Small({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <Text style={styles.small}>{children}</Text>;
}

export function Field({ label, wrong, ...input }: { label: string, wrong?: boolean } & TextInputProps) {
  const styles = useStyles();
  const colour = useColour();
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCorrect={false}
        spellCheck={false}
        placeholderTextColor={colour.faint}
        selectionColor={colour.tint}
        {...input}
        style={[styles.input, input.multiline && styles.tall, wrong && styles.wrong]}
      />
    </View>
  );
}

type ButtonProps = { label: string, onPress: () => void, plain?: boolean, busy?: boolean, disabled?: boolean };

export function Button({ label, onPress, plain, busy, disabled }: ButtonProps) {
  const styles = useStyles();
  const colour = useColour();
  const off = busy || disabled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: !!busy, disabled: !!off }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [styles.button, !plain && styles.filled, (pressed || off) && styles.faded]}
    >
      {busy && <ActivityIndicator color={plain ? colour.tint : colour.onTint} />}
      <Text style={[styles.buttonText, plain && styles.plainText]}>{label}</Text>
    </Pressable>
  );
}

/** Something that went wrong, or to know: what it was, and what to do about it. */
export function Notice({ title, children, tone = 'bad' }: { title: string, children: ReactNode, tone?: 'bad' | 'warn' }) {
  const styles = useStyles();
  const colour = useColour();
  return (
    <View style={[styles.card, styles.notice, { borderLeftColor: colour[tone] }]} accessible>
      <Text style={styles.noticeTitle}>{title}</Text>
      <Text style={styles.noticeText}>{children}</Text>
    </View>
  );
}

export function Rows({ rows }: { rows: { name: string, note?: string, good?: boolean }[] }) {
  const styles = useStyles();
  const colour = useColour();
  return (
    <View style={styles.card}>
      {rows.map((r, i) => (
        <View key={r.name} style={[styles.row, i > 0 && styles.rowLine]} accessible>
          <View style={styles.rowBoth}>
            <Text style={styles.rowName}>{r.name}</Text>
            {r.note && <Text style={[styles.rowNote, r.good && { color: colour.good }]}>{r.note}</Text>}
          </View>
        </View>
      ))}
    </View>
  );
}

/** Some rows under a heading, and what there is to say of them. */
export function Section({ title, note, children }: { title: string, note?: string | null, children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <Text style={styles.heading} accessibilityRole="header">{title}</Text>
      <View style={styles.card}>{children}</View>
      {note && <Small>{note}</Small>}
    </View>
  );
}

type LineProps = { name: string, note?: string, first?: boolean, good?: boolean, link?: boolean, bad?: boolean, onPress?: () => void };

/** One row: something to read, or to press. */
export function Line({ name, note, first, good, link, bad, onPress }: LineProps) {
  const styles = useStyles();
  const colour = useColour();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'} accessibilityLabel={note ? `${name}, ${note}` : name} disabled={!onPress} onPress={onPress}
      style={({ pressed }) => [styles.row, !first && styles.rowLine, pressed && styles.faded]}
    >
      <View style={styles.rowBoth}>
        <Text style={[styles.rowName, link && styles.plainText, bad && { color: colour.bad }]}>{name}</Text>
        {note && <Text style={[styles.rowNote, good && { color: colour.good }]} numberOfLines={2}>{note}</Text>}
      </View>
      {onPress && !link && <Text style={styles.rowMore}>{'›'}</Text>}
    </Pressable>
  );
}

export function SwitchLine({ name, note, first, on, onChange }: { name: string, note?: string, first?: boolean, on: boolean, onChange: (on: boolean) => void }) {
  const styles = useStyles();
  const colour = useColour();
  return (
    <View style={[styles.row, !first && styles.rowLine]}>
      <View style={styles.rowWords}>
        <Text style={styles.rowTitle}>{name}</Text>
        {note && <Small>{note}</Small>}
      </View>
      <Switch accessibilityLabel={name} trackColor={{ true: colour.on }} value={on} onValueChange={onChange} />
    </View>
  );
}

/** How far along something is, 0 to 1. */
export function Bar({ label, fraction }: { label: string, fraction: number }) {
  const styles = useStyles();
  const percent = Math.floor(Math.min(Math.max(fraction, 0), 1) * 100);
  return (
    <View style={styles.bar} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: percent }}>
      <View style={[styles.barIn, { width: `${percent}%` }]} />
    </View>
  );
}

/** Asks, and waits to be told. */
export const confirm = (title: string, what: string, yes: string, bad = false, no = 'Cancel'): Promise<boolean> => new Promise((tell) => {
  Alert.alert(title, what, [
    { text: no, style: 'cancel', onPress: () => tell(false) },
    { text: yes, style: bad ? 'destructive' : 'default', onPress: () => tell(true) },
  ]);
});

const useStyles = themed((colour) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colour.page },
  inside: { padding: 20, gap: 18 },
  title: { fontSize: 32, fontWeight: '700', color: colour.text },
  words: { fontSize: 17, lineHeight: 23, color: colour.text },
  small: { fontSize: 13, lineHeight: 18, color: colour.soft },
  label: { fontSize: 15, color: colour.soft, marginBottom: 6 },
  input: {
    backgroundColor: colour.card, color: colour.text, fontSize: 17, minHeight: 48, paddingHorizontal: 14, paddingVertical: 12,
    borderRadius: 12, borderWidth: 1, borderColor: 'transparent',
  },
  tall: { minHeight: 120, maxHeight: 260, lineHeight: 22 },
  wrong: { borderColor: colour.bad },
  button: { minHeight: 50, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
  filled: { backgroundColor: colour.tint },
  faded: { opacity: 0.5 },
  buttonText: { fontSize: 17, fontWeight: '600', color: colour.onTint, flexShrink: 1, textAlign: 'center' },
  plainText: { color: colour.tint },
  card: { backgroundColor: colour.card, borderRadius: 12, overflow: 'hidden' },
  notice: { padding: 14, gap: 4, borderLeftWidth: 4 },
  noticeTitle: { fontSize: 17, fontWeight: '600', color: colour.text },
  noticeText: { fontSize: 15, lineHeight: 21, color: colour.text },
  row: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', gap: 12, alignItems: 'center' },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  rowName: { fontSize: 17, color: colour.text, flexGrow: 1, flexShrink: 1 },
  rowBoth: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 2 }, // the note under the name, where they don't fit
  rowTitle: { fontSize: 17, color: colour.text },
  rowWords: { flex: 1, gap: 2 },
  rowMore: { fontSize: 20, color: colour.faint },
  section: { gap: 8 },
  heading: { fontSize: 20, fontWeight: '700', color: colour.text },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: colour.fill },
  barIn: { height: 8, borderRadius: 4, backgroundColor: colour.tint },
  rowNote: { flexShrink: 1, fontSize: 15, color: colour.soft },
}));
