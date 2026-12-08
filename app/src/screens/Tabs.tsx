// Regular mode's three tabs. Each stays as it was left while another is looked at. All words DRAFT.
import { useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Gateway } from '../net/gateway';
import type { Settings } from '../store/settings';
import { colour } from '../theme/theme';
import { Chat } from './Chat';
import { Home } from './Home';
import { Page, Title, Words } from './parts';

type Props = { gateway: Gateway, settings: Settings, onPairAgain: () => void };

const TABS = ['CHAT', 'TIINY', 'SETTINGS'] as const;
type Tab = (typeof TABS)[number];

export function Tabs({ gateway, settings, onPairAgain }: Props) {
  const [tab, setTab] = useState<Tab>('CHAT');
  const { bottom } = useSafeAreaInsets();

  const panes: Record<Tab, React.ReactNode> = {
    CHAT: <Chat gateway={gateway} settings={settings} />,
    TIINY: <Page><Title>Your Tiiny</Title><Words>What is on your Tiiny will be shown here.</Words></Page>,
    SETTINGS: <Home gateway={gateway} daemons={settings.daemons} onPairAgain={onPairAgain} />,
  };
  const go = (to: Tab) => {
    Keyboard.dismiss();
    setTab(to);
  };

  return (
    <View style={styles.all}>
      {TABS.map((t) => <View key={t} style={[styles.all, t !== tab && styles.away]}>{panes[t]}</View>)}
      <View style={[styles.bar, { paddingBottom: bottom }]} accessibilityRole="tablist">
        {TABS.map((t) => (
          <Pressable key={t} style={styles.tab} accessibilityRole="tab" accessibilityState={{ selected: t === tab }} onPress={() => go(t)}>
            <Text style={[styles.label, t === tab && styles.here]} maxFontSizeMultiplier={1.4}>{t}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  all: { flex: 1 },
  away: { display: 'none' },
  bar: { flexDirection: 'row', backgroundColor: colour.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  tab: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 13, fontWeight: '600', letterSpacing: 0.5, color: colour.soft },
  here: { color: colour.tint },
});
