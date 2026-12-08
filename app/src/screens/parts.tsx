import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { colour } from '../theme/theme';

export function Page({ children }: { children: ReactNode }) {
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

export const Title = ({ children }: { children: ReactNode }) => <Text style={styles.title} accessibilityRole="header">{children}</Text>;
export const Words = ({ children }: { children: ReactNode }) => <Text style={styles.words}>{children}</Text>;
export const Small = ({ children }: { children: ReactNode }) => <Text style={styles.small}>{children}</Text>;

export function Field({ label, wrong, ...input }: { label: string, wrong?: boolean } & TextInputProps) {
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCorrect={false}
        spellCheck={false}
        placeholderTextColor={colour.faint}
        style={[styles.input, wrong && styles.wrong]}
        {...input}
      />
    </View>
  );
}

type ButtonProps = { label: string, onPress: () => void, plain?: boolean, busy?: boolean, disabled?: boolean };

export function Button({ label, onPress, plain, busy, disabled }: ButtonProps) {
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
  return (
    <View style={[styles.card, styles.notice, { borderLeftColor: colour[tone] }]} accessible>
      <Text style={styles.noticeTitle}>{title}</Text>
      <Text style={styles.noticeText}>{children}</Text>
    </View>
  );
}

export function Rows({ rows }: { rows: { name: string, note?: string, good?: boolean }[] }) {
  return (
    <View style={styles.card}>
      {rows.map((r, i) => (
        <View key={r.name} style={[styles.row, i > 0 && styles.rowLine]} accessible>
          <Text style={styles.rowName}>{r.name}</Text>
          {r.note && <Text style={[styles.rowNote, r.good && { color: colour.good }]}>{r.note}</Text>}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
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
  wrong: { borderColor: colour.bad },
  button: { minHeight: 50, borderRadius: 14, paddingHorizontal: 16, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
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
  rowName: { fontSize: 17, color: colour.text, flex: 1 },
  rowNote: { fontSize: 15, color: colour.soft },
});
