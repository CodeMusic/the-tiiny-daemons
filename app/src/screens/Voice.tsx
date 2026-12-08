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
import { MUSIC_STEPS } from '../song/ready';
import { hush, speaker } from '../voice/running';
import { stepsOf, type Asker, type Steps } from '../voice/steps';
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

type Props = { gateway: Gateway, settings: Settings, up: boolean };
/** What it is of, as it is named, and as it begins a sentence; and that it can be tried. */
type Of = { steps: Steps, it: string, It: string, tryIt: string };

/** How the voice is coming along, and that it can be tried: over the place to type, where there are answers to speak. */
export function VoiceNotice({ daemon, ...props }: Props & { daemon: Daemon | null }) {
  const tryIt = daemon ? 'Your daemons can speak. Try it: tap the speech button.' : 'Your Tiiny can read aloud. Try it: tap Speak under an answer.';
  return <StepsNotice {...props} steps={stepsOf(props.gateway, keep)} it={daemon ? 'its voice' : 'the voice'} It={daemon ? 'Its voice' : 'The voice'} tryIt={tryIt} />;
}

/** And how what makes songs is. */
export function MusicNotice({ name, ...props }: Props & { name: string }) {
  return <StepsNotice {...props} steps={stepsOf(props.gateway, keep, MUSIC_STEPS)} it="the song maker" It="The song maker" tryIt={`${name} can sing new songs now. Ask again.`} />;
}

function StepsNotice({ gateway, settings, up, steps, it, It, tryIt }: Props & Of) {
  const styles = useStyles();
  const notice = useSyncExternalStore(steps.subscribe, steps.now);
  const trying = notice?.is === 'try' && up;
  useEffect(() => { if (trying) steps.shown(); }, [trying, steps]);

  let inside = null;
  if (notice?.is === 'coming') {
    const fraction = notice.progress?.fraction;
    inside = (
      <View style={styles.fill}>
        <Text style={styles.words}>{`${It}: ${comingWords(notice.progress ?? undefined)}`}</Text>
        {typeof fraction === 'number' && <Bar label={`Downloading ${it}`} fraction={fraction} />}
      </View>
    );
  } else if (notice?.is === 'loading') {
    inside = <><Text style={[styles.words, styles.fill]}>{`Loading ${it}…`}</Text><ActivityIndicator /></>;
  } else if (notice?.is === 'here' && settings.kind === 'owner') {
    inside = (
      <>
        <Text style={[styles.words, styles.fill]}>{`${It} is on your Tiiny. Load it now?`}</Text>
        <Action label="Not now" onPress={() => steps.dismiss()} />
        <Action label="Load" name={`Load ${it}`} onPress={() => { void steps.load(settings); }} />
      </>
    );
  } else if (notice?.is === 'try' || notice?.is === 'wrong') {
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
      <Room gateway={gateway} id={notice?.is === 'room' && up ? notice.id : null} onLoad={(id) => steps.loadAnyway(id)} onClose={() => steps.dismiss()} />
    </>
  );
}

function Room({ gateway, id, onLoad, onClose }: { gateway: Gateway, id: string | null, onLoad: (id: string) => void, onClose: () => void }) {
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
