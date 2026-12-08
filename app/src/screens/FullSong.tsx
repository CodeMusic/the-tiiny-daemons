// A song made to order: settling on its words, and its bubble. All words DRAFT.
import { use, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, ScrollView, Share, StyleSheet, Text, View } from 'react-native';

import phoneMind from '../../modules/phone-mind';
import { canSwitchThinking, thinkers } from '../chat/turns';
import { SONG_COMMAND } from '../commands/run';
import { runs } from '../commands/running';
import { daemonOf, type Daemon } from '../daemons/catalog';
import { askMinds, allowed } from '../minds/chain';
import type { Gateway } from '../net/gateway';
import type { BeginSong } from '../song/asking';
import { Desk } from '../song/desk';
import { check, make, plan, songOf, type Plan } from '../song/full';
import { makersAt, MUSIC_STEPS } from '../song/ready';
import type { Run, Song } from '../store/chats';
import { keep, minds, voices } from '../store/db';
import { mediaUri, namedCopy } from '../store/media';
import type { Settings } from '../store/settings';
import { listOf } from '../tiiny/list';
import { sizeWords, suggested } from '../tiiny/models';
import { themed, useColour } from '../theme/use';
import { hush, playOwn } from '../voice/running';
import { stepsOf, type Asker } from '../voice/steps';
import { sayable } from '../voice/words';
import { Action } from './Bubble';
import { Button, confirm, Field, Notice, Small, Words } from './parts';
import { Sheet } from './Sheet';
import { SongsHere } from './songs';
import { Sound } from './Sound';

const asker: Asker = {
  download: (size) => confirm(
    'Your daemon can sing new songs',
    `Your Tiiny needs a song maker first. Download it? Its size: ${sizeWords(size)}. Your Tiiny downloads it by itself, so you can go on chatting, or close this app.`,
    'Download', false, 'Not now',
  ),
  load: () => confirm('Load the song maker?', 'It is on your Tiiny, but not loaded. There is room for it.', 'Load', false, 'Not now'),
  owner: () => Alert.alert("Your daemon can't sing new songs yet", 'It needs a song maker loaded on your Tiiny, and this phone can only chat. Ask whoever set up the gateway.'),
};

type Asked = Parameters<Desk['open']>[0];

/** Settling on a song with this daemon: what begins it, or null if it is thought better of, or can't be made yet. */
export function useSongs(gateway: Gateway, settings: Settings, daemon: Daemon): { desk: Desk, settle: (asked: Asked) => Promise<BeginSong | null>, readying: boolean } {
  const [readying, setReadying] = useState(false); // it is being found out what can sing
  const [desk] = useState(() => new Desk());
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      desk.no();
    };
  }, [desk]);

  const ready = async () => {
    const makers = await makersAt(gateway, settings);
    if (makers.door || makers.other) return makers;
    if (gone.current) return null;
    const told = () => setReadying(false); // whatever is asked, or said, is enough
    const model = await stepsOf(gateway, keep, MUSIC_STEPS).press(settings, {
      download: (size) => { told(); return asker.download(size); }, load: () => { told(); return asker.load(); }, owner: () => { told(); asker.owner(); },
    });
    return model ? { door: false, other: true, model } : null;
  };

  const settle = async (asked: Asked): Promise<BeginSong | null> => {
    setReadying(true);
    const makers = await ready().finally(() => setReadying(false));
    if (!makers || gone.current) return null;
    desk.how = {
      check: (song) => check(daemon, song, makers),
      write: async (text, signal) => {
        const models = await listOf(gateway).fresh().catch(() => []);
        const row = thinkers(models).find((m) => m.id === settings.models.large) ?? suggested('large', models);
        return plan(daemon, minds.load(daemon, settings.mind), text, {
          ask: askMinds(gateway, settings.away, phoneMind), cfg: settings.mind, model: row?.id ?? '', thinking: canSwitchThinking(row) ? false : undefined,
          makers, signal,
        });
      },
    };
    const song = await desk.open(asked);
    return song && ((thread, words) => {
      hush();
      const { door, model } = makers;
      const start = (request: string) => make(daemon, song, { recipe: voices.recipe(daemon), door, model, request }, (wanted) => gateway.startSong(wanted, { allow: allowed(settings.away) }));
      runs.begin(thread, words, SONG_COMMAND.name, start, songOf(daemon, song, door));
    });
  };
  return { desk, settle, readying };
}

/** That a song has been heard asked for, until there is more to show. */
export function SongReadying({ name }: { name: string }) {
  const styles = useStyles();
  const colour = useColour();
  const words = `${name} is getting ready to sing…`;
  useEffect(() => { AccessibilityInfo.announceForAccessibility(sayable(words)); }, [words]);
  return (
    <View style={styles.readying} accessible accessibilityLabel={sayable(words)}>
      <ActivityIndicator color={colour.soft} />
      <Text style={styles.note}>{words}</Text>
    </View>
  );
}

/** Where its words are settled on. Over the chat, while they are. */
export function SongSheet({ desk, daemon }: { desk: Desk, daemon: Daemon }) {
  const styles = useStyles();
  const stage = useSyncExternalStore(desk.subscribe, desk.now);
  const [about, setAbout] = useState('');
  const asking = stage?.is === 'about';
  useEffect(() => { if (asking) setAbout(''); }, [asking]);
  const no = () => desk.no();
  return (
    <Sheet title={`A song from ${daemon.name}`} close="Cancel" up={stage !== null} onClose={no}>
      <ScrollView contentContainerStyle={styles.inside} automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled">
        {stage?.is === 'about' && (
          <>
            <Field label="What should it be about?" value={about} onChangeText={setAbout} multiline autoFocus />
            <Small>{`${daemon.name} writes the words, and shows you them first. To have your own sung, put them here: three lines or more.`}</Small>
            <Button label="Write the words" onPress={() => desk.about(about)} />
          </>
        )}
        {stage?.is === 'writing' && (
          <View style={styles.wait}>
            <ActivityIndicator />
            <Words>{`${daemon.name} is thinking of the words…`}</Words>
          </View>
        )}
        {stage?.is === 'wrong' && (
          <>
            <Notice title="No words came" tone="warn">{`${daemon.name} couldn't think of any this time. Nothing has been made.`}</Notice>
            <Button label="Try again" onPress={() => desk.again()} />
            <Button plain label="Write them myself" onPress={() => desk.mine()} />
          </>
        )}
        {stage?.is === 'words' && <TheWords desk={desk} plan={stage.plan} wrong={stage.wrong} name={daemon.name} />}
      </ScrollView>
    </Sheet>
  );
}

function TheWords({ desk, plan: { title, lyrics }, wrong, name }: { desk: Desk, plan: Plan, wrong: string | null, name: string }) {
  return (
    <>
      <Field label="Title" value={title} onChangeText={(t) => desk.edit({ title: t })} maxLength={60} />
      <Field label="Words" value={lyrics} onChangeText={(l) => desk.edit({ lyrics: l })} multiline />
      {wrong && <Notice title="Not yet" tone="warn">{wrong}</Notice>}
      <Small>{`${name} sings these, with its own melody behind. Change them as you like. The song is made at home, and takes a few minutes.`}</Small>
      <Button label="Make the song" disabled={!lyrics.trim()} onPress={() => desk.yes()} />
    </>
  );
}

const FEW = 4; // lines, until the rest are asked for

/** A song in the conversation: being made, made, or not. */
export function SongBubble({ song, run: { message, state, file, why } }: { song: Song, run: Run }) {
  const styles = useStyles();
  const colour = useColour();
  const seen = useSyncExternalStore(runs.subscribe, () => runs.seen(message));
  const again = use(SongsHere);
  const [all, setAll] = useState(false);
  const daemon = daemonOf(song.daemon);
  const made = state === 'done';
  const waiting = !file && !why && state !== 'failed' && !seen?.unfetched;
  const lines = song.lyrics.trim().split('\n');
  const how = seen?.away ? "Your home computer can't be reached. Still looking."
    : made ? 'Fetching the song'
      : state === 'starting' ? 'Sending the words home'
        : seen?.waiting ? 'Waiting its turn'
          : 'Being made at home. This takes a few minutes, and you can close the app.';
  const share = async () => {
    try {
      await Share.share({ url: namedCopy(file, song.title) });
    } catch {
      Alert.alert('Not shared', "This song couldn't be shared. Check that this iPhone has room left.");
    }
  };
  return (
    <View style={styles.bubble}>
      <Text style={styles.kind}>{daemon ? `A song from ${daemon.name}` : 'A song'}</Text>
      <Text style={styles.title}>{song.title}</Text>
      <Text style={styles.lyrics} selectable accessibilityLabel={sayable(song.lyrics)}>{(all ? lines : lines.slice(0, FEW)).join('\n')}</Text>
      {lines.length > FEW && <View style={styles.line}><Action label={all ? 'Fewer words' : 'All the words'} onPress={() => setAll(!all)} /></View>}
      {!!file && <Sound uri={mediaUri(file)} />}
      {!!file && <View style={styles.line}><Action label="Keep or share" onPress={share} /></View>}
      {waiting && <View style={styles.doing}><ActivityIndicator color={colour.soft} /><Text style={styles.note}>{how}</Text></View>}
      {made && !file && seen?.unfetched && <Text style={styles.note}>The song couldn't be fetched. It will be tried again when the app is next opened.</Text>}
      {!!why && <Text style={styles.note}>{why}</Text>}
      {state === 'failed' && (
        <View style={styles.line}>
          {daemon && <Action label="Hear its own song" onPress={() => playOwn(daemon)} />}
          {again && <Action label="Try again" onPress={() => again(song)} />}
        </View>
      )}
    </View>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  inside: { padding: 20, gap: 18 },
  readying: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colour.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  wait: { alignItems: 'center', gap: 14, paddingVertical: 60 },
  bubble: { gap: 10, backgroundColor: colour.card, borderRadius: 18, padding: 14 },
  kind: { fontSize: 13, fontWeight: '600', color: colour.soft },
  title: { fontSize: 20, fontWeight: '700', color: colour.text },
  lyrics: { fontSize: 17, lineHeight: 25, color: colour.text },
  note: { flexShrink: 1, fontSize: 15, lineHeight: 20, color: colour.soft },
  doing: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 20, rowGap: 6 },
}));
