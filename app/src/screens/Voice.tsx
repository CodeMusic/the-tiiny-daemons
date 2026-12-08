// Speaking in a chat: what pressing the speaker does, and the steps to a voice on the Tiiny. All words DRAFT.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';

import { nameOf } from '../chat/turns';
import type { Daemon } from '../daemons/catalog';
import type { Gateway, Model, Npu } from '../net/gateway';
import { keep } from '../store/db';
import type { Settings } from '../store/settings';
import { whyNot } from '../tiiny/actions';
import { listOf } from '../tiiny/list';
import { comingWords, sizeWords } from '../tiiny/models';
import { themed } from '../theme/use';
import { askVoice } from '../voice/ask';
import { hush, speaker } from '../voice/running';
import { stepsOf, type Asker } from '../voice/steps';
import { Action } from './Bubble';
import { Bar, confirm } from './parts';
import { RoomSheet } from './RoomSheet';
import type { Speakable } from './speaks';
import { unloadAsking } from './unload';

const asker = (daemon: Daemon | null): Asker => ({
  download: (size) => confirm(
    daemon ? 'Your daemon can speak in its own tongue' : 'Your Tiiny can read aloud',
    `${daemon ? 'Download its voice?' : 'Download a voice?'} Its size: ${sizeWords(size)}. Your Tiiny downloads it by itself, so you can go on chatting, or close this app.`,
    'Download', false, 'Not now',
  ),
  load: () => confirm(daemon ? 'Load its voice?' : 'Load the voice?', 'It is on your Tiiny, but not loaded. There is room for it.', 'Load', false, 'Not now'),
  owner: () => Alert.alert(
    daemon ? "Your daemon can't speak yet" : "Your Tiiny can't read aloud yet",
    'It needs a voice loaded on your Tiiny, and this phone can only chat. Ask whoever set up the gateway.',
  ),
});

/** What the speaker beside an answer does. `models` are the Tiiny's, as last seen. */
export function useVoice(gateway: Gateway, settings: Settings, models: Model[] | null, daemon: Daemon | null): (answer: Speakable) => void {
  const { kind, models: { voice } } = settings;
  useEffect(() => { if (models) stepsOf(gateway, keep).look(models, settings); }, [gateway, models, kind, voice]);

  const press = ({ id, text, home }: Speakable) => {
    if (speaker.doing(id)) return speaker.stop();
    hush();
    const away = home ? { ...settings.away, world: false } : settings.away;
    void speaker.speak({ id, text }, daemon, {
      ask: askVoice(gateway, away), voice, phone: away.phone, ready: (signal) => stepsOf(gateway, keep).press(settings, asker(daemon), signal),
    });
  };
  const latest = useRef(press);
  useEffect(() => { latest.current = press; });
  return useCallback((answer) => latest.current(answer), []);
}

type Props = { gateway: Gateway, settings: Settings, daemon: Daemon | null, up: boolean };

/** How the voice is coming along, and that it can be tried: over the place to type, where there are answers to speak. */
export function VoiceNotice({ gateway, settings, daemon, up }: Props) {
  const styles = useStyles();
  const steps = stepsOf(gateway, keep);
  const notice = useSyncExternalStore(steps.subscribe, steps.now);
  const trying = notice?.is === 'try' && up;
  useEffect(() => { if (trying) steps.shown(); }, [trying, steps]);
  const its = daemon ? 'its' : 'the';

  let inside = null;
  if (notice?.is === 'coming') {
    const fraction = notice.progress?.fraction;
    inside = (
      <View style={styles.fill}>
        <Text style={styles.words}>{`${daemon ? 'Its' : 'The'} voice: ${comingWords(notice.progress ?? undefined)}`}</Text>
        {typeof fraction === 'number' && <Bar label={`Downloading ${its} voice`} fraction={fraction} />}
      </View>
    );
  } else if (notice?.is === 'loading') {
    inside = <><Text style={[styles.words, styles.fill]}>{`Loading ${its} voice…`}</Text><ActivityIndicator /></>;
  } else if (notice?.is === 'here' && settings.kind === 'owner') {
    inside = (
      <>
        <Text style={[styles.words, styles.fill]}>{`${daemon ? 'Its' : 'The'} voice is on your Tiiny. Load it now?`}</Text>
        <Action label="Not now" onPress={() => steps.dismiss()} />
        <Action label="Load" name={`Load ${its} voice`} onPress={() => { void steps.load(settings); }} />
      </>
    );
  } else if (notice?.is === 'try' || notice?.is === 'wrong') {
    const tryIt = daemon ? 'Your daemons can speak. Try it: tap the speech button.' : 'Your Tiiny can read aloud. Try it: tap Speak under an answer.';
    inside = (
      <>
        <Text style={[styles.words, styles.fill]}>{notice.is === 'wrong' ? notice.why : tryIt}</Text>
        <Action label="OK" onPress={() => steps.dismiss()} />
      </>
    );
  }
  return (
    <>
      {inside && <View style={styles.strip}>{inside}</View>}
      <VoiceRoom gateway={gateway} id={notice?.is === 'room' && up ? notice.id : null} onLoad={(id) => steps.loadAnyway(id)} onClose={() => steps.dismiss()} />
    </>
  );
}

function VoiceRoom({ gateway, id, onLoad, onClose }: { gateway: Gateway, id: string | null, onLoad: (id: string) => void, onClose: () => void }) {
  const list = listOf(gateway);
  const up = id !== null;
  const look = useCallback((tell: () => void) => (up ? list.look(tell) : () => {}), [list, up]);
  const { models, at, wrong } = useSyncExternalStore(look, list.now);
  const [npu, setNpu] = useState<Npu | null>(null);
  const [busy, setBusy] = useState<Record<string, string>>({});
  useEffect(() => { if (up) gateway.npu().then(setNpu, () => {}); }, [gateway, up, at]);

  const unload = async (other: string) => {
    if (busy[other]) return;
    setBusy((was) => ({ ...was, [other]: 'Unloading' }));
    try {
      await unloadAsking(gateway, other, nameOf(models, other));
    } catch (e) {
      Alert.alert('Not done', whyNot(e));
    } finally {
      setBusy(({ [other]: _, ...rest }) => rest);
      gateway.npu().then(setNpu, () => {});
    }
  };
  return <RoomSheet id={id} npu={npu} models={models ?? []} busy={busy} off={!!wrong || !models} onUnload={unload} onLoad={onLoad} onClose={onClose} />;
}

const useStyles = themed((colour) => StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colour.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  fill: { flex: 1, gap: 8 },
  words: { fontSize: 15, lineHeight: 20, color: colour.text },
}));
