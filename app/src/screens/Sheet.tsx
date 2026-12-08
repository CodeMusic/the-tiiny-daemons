import type { ReactNode } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';

import { themed } from '../theme/use';
import { Action } from './Bubble';

/** Something that comes up over the screen, until it is done with. */
export function Sheet({ title, up, close = 'Done', onClose, children }: { title: string, up: boolean, close?: string, onClose: () => void, children: ReactNode }) {
  const styles = useStyles();
  return (
    <Modal visible={up} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.sheet}>
        <View style={styles.head}>
          <Text style={styles.title} maxFontSizeMultiplier={1.5} accessibilityRole="header">{title}</Text>
          <Action label={close} onPress={onClose} />
        </View>
        {children}
      </View>
    </Modal>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colour.page },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: 20, paddingBottom: 8 },
  title: { flexShrink: 1, fontSize: 22, fontWeight: '700', color: colour.text },
}));
