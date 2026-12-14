// The three tabs: the first is CHAT in regular mode, and DAEMON in DAEMONS mode. Each stays as it was left while another is looked at. All words DRAFT.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { daemonOf, type Daemon } from '../daemons/catalog';
import type { Gateway } from '../net/gateway';
import type { Change, Settings } from '../store/settings';
import { themed } from '../theme/use';
import { Chat } from './Chat';
import { Choose } from './Choose';
import { DaemonChat } from './DaemonChat';
import { SettingsTab } from './Settings';
import { Tiiny } from './Tiiny';
import { useCommands } from './useCommands';
import { useDreaming } from './useDreaming';
import { useHome } from './useHome';
import { useRetelling } from './useRetelling';
import type { ChatProps } from './useTalk';

import '../tiiny/awake';

type Props = { gateway: Gateway, settings: Settings, onChange: (change: Change) => void, onPairAgain: () => void };

const TABS = ['TALK', 'TIINY', 'SETTINGS'] as const;
type Tab = (typeof TABS)[number];

export function Tabs({ gateway, settings, onChange, onPairAgain }: Props) {
  const styles = useStyles();
  const [tab, setTab] = useState<Tab>('TALK');
  const { top, bottom } = useSafeAreaInsets();

  const home = useHome(gateway, tab);
  const commands = useCommands(gateway, home.status, settings.experiments);
  useRetelling(gateway, settings);
  useDreaming(gateway, settings);
  const kind = home.status?.kind ?? settings.kind;
  useEffect(() => { if (kind !== settings.kind) onChange({ kind }); }, [kind]);

  const talk: ChatProps = { gateway, settings, commands: home.reach === 'away' ? null : commands, up: tab === 'TALK' };
  const panes: Record<Tab, React.ReactNode> = {
    TALK: settings.daemons ? <DaemonTab {...talk} onChange={onChange} /> : <Chat {...talk} />,
    TIINY: <Tiiny gateway={gateway} owner={kind === 'owner'} up={tab === 'TIINY'} />,
    SETTINGS: <SettingsTab gateway={gateway} settings={settings} home={home} commands={commands} up={tab === 'SETTINGS'} onChange={onChange} onPairAgain={onPairAgain} />,
  };
  const go = (to: Tab) => {
    Keyboard.dismiss();
    setTab(to);
  };

  return (
    <View style={styles.all}>
      {TABS.map((t) => <View key={t} style={[styles.all, t !== tab && styles.away]}>{panes[t]}</View>)}
      {tab !== 'TALK' && <View pointerEvents="none" style={[styles.clock, { height: top }]} />}
      <View style={[styles.bar, { paddingBottom: bottom }]} accessibilityRole="tablist">
        {TABS.map((t) => (
          <Pressable key={t} style={[styles.tab, t === tab && styles.over]} accessibilityRole="tab" accessibilityState={{ selected: t === tab }} onPress={() => go(t)}>
            <Text style={[styles.label, t === tab && styles.here]} maxFontSizeMultiplier={1.4}>{t === 'TALK' ? (settings.daemons ? 'DAEMON' : 'CHAT') : t}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** The daemon being talked with, or all of them to choose from. The chat stays as it was left meanwhile. */
function DaemonTab({ onChange, ...talk }: ChatProps & Pick<Props, 'onChange'>) {
  const styles = useStyles();
  const daemon = daemonOf(talk.settings.daemon);
  const [choosing, setChoosing] = useState(!daemon);
  const latest = useRef(onChange);
  useEffect(() => { latest.current = onChange; });
  const choose = useCallback(({ id }: Daemon) => {
    latest.current((now) => (now.daemon === id ? {} : { daemon: id }));
    setChoosing(false);
  }, []);
  const leave = () => {
    Keyboard.dismiss();
    setChoosing(true);
  };
  const all = choosing || !daemon;
  return (
    <>
      {daemon && <View style={[styles.all, all && styles.away]}><DaemonChat key={daemon.id} {...talk} up={talk.up && !all} daemon={daemon} onLeave={leave} /></View>}
      {all && <Choose chosen={daemon} onChoose={choose} />}
    </>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  all: { flex: 1 },
  away: { display: 'none' },
  clock: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: colour.page }, // or what is scrolled past shows behind the time
  bar: { flexDirection: 'row', backgroundColor: colour.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  tab: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderTopWidth: 2, borderTopColor: 'transparent' },
  over: { borderTopColor: colour.tint },
  label: { fontSize: 13, fontWeight: '600', letterSpacing: 0.5, color: colour.soft },
  here: { color: colour.tint },
}));
