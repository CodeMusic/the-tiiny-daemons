// The DAEMON tab, with one chosen: meeting it, and then the one conversation there is with it. All words DRAFT.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Daemon } from '../daemons/catalog';
import { systemFor } from '../daemons/prompt';
import { beginTalk, gateOf, talkWith } from '../daemons/talk';
import { talkMoves } from '../mind/minds';
import { mindConfig, scoring } from '../mind/running';
import type { Song } from '../store/chats';
import { chats, minds } from '../store/db';
import { themed } from '../theme/use';
import type { Desk } from '../song/desk';
import { hush } from '../voice/running';
import { ModelButton, ModelMissing, ModelSheet } from './ChatSheets';
import { Composer } from './Composer';
import { FacesHere, type Faces } from './faces';
import { SongReadying, SongSheet, useSongs } from './FullSong';
import { Meet } from './Meet';
import { Messages } from './Messages';
import { Picture } from './Profile';
import { useShrink } from './Shrink';
import { crisp, Sprite } from './Sprite';
import { SingButton, SongWords } from './Song';
import { SongsHere } from './songs';
import { SpeaksHere } from './speaks';
import { useRounds, useTalk, type ChatProps } from './useTalk';
import { MusicNotice, useVoice, VoiceNotice } from './Voice';

const FACE = crisp(44);

/** Draw another daemon's with another `key`: what is typed to one is never sent to another. */
export function DaemonChat({ daemon, onLeave, ...props }: ChatProps & { daemon: Daemon, onLeave: () => void }) {
  const styles = useStyles();
  const { settings: { profile } } = props;
  const [choosing, setChoosing] = useState(false); // a model
  const [said, setSaid] = useState(0);
  const rounds = useRounds();
  const thread = useMemo(() => talkWith(chats, daemon)?.id ?? null, [daemon, rounds, said]);
  const { top } = useSafeAreaInsets();

  const all = useRef<View>(null);
  const big = useRef<View>(null);
  const shrink = useShrink(daemon, all, big);

  const { desk, settle, readying } = useSongs(props.gateway, props.settings, daemon);

  const { answering, send, stop, retry, model } = useTalk({
    ...props, thread, daemon: daemon.name, gate: gateOf(daemon),
    system: () => {
      const now = Date.now();
      const mind = minds.load(daemon, props.settings.mind);
      return { system: systemFor(daemon, mind, props.settings, { short: false, now }), shortSystem: systemFor(daemon, mind, props.settings, { short: true, now }) };
    },
    begin: (_, newModel) => beginTalk(chats, daemon, newModel),
    song: settle,
    onSaid: () => {
      if (thread === null) shrink.begin();
      setSaid((n) => n + 1);
    },
    onAnswered: (ask, said, answered) => { void scoring.add(() => talkMoves(ask, { minds, daemon, said, answered, cfg: mindConfig })); },
  });

  // A song asked for with no message: the Sing button held, or one tried again.
  const sing = async (asked: Parameters<Desk['open']>[0]) => {
    const gate = gateOf(daemon);
    if (thread === null || gate.busy) return;
    gate.busy = true;
    try {
      const begin = await settle(asked);
      begin?.(thread, desk.asked());
    } catch {
      Alert.alert('Not sent', "This iPhone couldn't keep your song. Check that it has room left.");
    } finally {
      gate.busy = false;
    }
  };
  const latest = useRef(sing);
  useEffect(() => { latest.current = sing; });
  const again = useCallback(({ title, style, lyrics }: Song) => { void latest.current({ plan: { title, style, lyrics } }); }, []);

  const speak = useVoice(props.gateway, props.settings, model.models, daemon);

  useEffect(() => hush, []); // another daemon, or none, and this one is left

  const { place } = shrink;
  const faces = useMemo((): Faces => ({
    mine: <Picture quiet name={profile.picture} person={profile.name} size={FACE} />,
    theirs: place(<Sprite daemon={daemon} size={FACE} />),
    name: daemon.name,
    size: FACE,
  }), [daemon, profile.picture, profile.name, place]);

  const pickModel = () => {
    model.look();
    setChoosing(true);
  };

  return (
    <View ref={all} collapsable={false} style={styles.all}>
      {shrink.going /* under what is said, so that none of it is hidden */}
      <KeyboardAvoidingView behavior="padding" style={styles.all}>
        <View style={[styles.head, { paddingTop: top + 4 }]}>
          <Pressable style={({ pressed }) => [styles.back, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${daemon.name}. Choose another daemon`} hitSlop={6} onPress={onLeave}>
            <Text style={styles.arrow} maxFontSizeMultiplier={1.15}>{'‹'}</Text>
            <Text style={styles.name} maxFontSizeMultiplier={1.15}>{daemon.name}</Text>
          </Pressable>
          {thread !== null && <SingButton daemon={daemon} onAsk={() => { void sing(null); }} />}
          <ModelButton end {...model} onPress={pickModel} />
        </View>
        <ModelMissing chosen={model.chosen} onPress={pickModel} />

        {thread === null
          ? <Meet daemon={daemon} picture={big} />
          : <FacesHere value={faces}><SpeaksHere value={speak}><SongsHere value={again}><Messages thread={thread} rounds={rounds} onRetry={retry} /></SongsHere></SpeaksHere></FacesHere>}

        {thread !== null && <VoiceNotice gateway={props.gateway} settings={props.settings} daemon={daemon} up={props.up} />}
        <MusicNotice gateway={props.gateway} settings={props.settings} name={daemon.name} up={props.up} />
        {thread !== null && <SongWords daemon={daemon} />}
        {readying && <SongReadying name={daemon.name} />}
        <Composer at={() => `daemon ${daemon.id}`} answering={answering} hint={thread === null ? `Say hello to ${daemon.name}` : 'Message'} onSend={send} onStop={stop} />
        <SongSheet desk={desk} daemon={daemon} />
        <ModelSheet up={choosing} {...model} onClose={() => setChoosing(false)} />
      </KeyboardAvoidingView>
    </View>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  all: { flex: 1 },
  head: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 6, backgroundColor: colour.card,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colour.line,
  },
  back: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  pressed: { opacity: 0.5 },
  arrow: { fontSize: 30, lineHeight: 34, color: colour.tint },
  name: { fontFamily: 'Menlo-Bold', fontSize: 18, letterSpacing: 0.5, color: colour.tint },
}));
