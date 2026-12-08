// A command's bubble: how it is getting on, then what came back, shown as it is. Words from a command are only ever words: plain text,
// with nothing in them to press. All words DRAFT.
import { useEvent, useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { memo, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { shownAs } from '../commands/runs';
import { runs } from '../commands/running';
import type { Retelling, Run, Song } from '../store/chats';
import { mediaUri } from '../store/media';
import { themed } from '../theme/use';
import { Answer, Copy } from './Bubble';
import { SongBubble } from './FullSong';
import { Bar } from './parts';
import { BROKEN, Sound } from './Sound';
import { useTurn } from './useTurn';

type Props = { text: string, run: Run, retold?: Retelling, song?: Song };

/** `retold` is what a daemon said of it: after what came back, never instead. With `song`, that is what it is. */
export const Ran = memo(function Ran({ song, ...props }: Props) {
  return song ? <SongBubble song={song} run={props.run} /> : <Result {...props} />;
});

function Result({ text, run, retold }: Omit<Props, 'song'>) {
  const styles = useStyles();
  const seen = useSyncExternalStore(runs.subscribe, () => runs.seen(run.message));
  const { name, state, mime, file, why } = run;
  const kind = shownAs(mime);
  const going = state === 'starting' || state === 'going';
  const coming = state === 'done' && kind !== null && !file && !why;
  const progress = seen?.progress ?? 0;
  return (
    <>
      <View style={styles.ran}>
        <Text style={styles.name}>{name}</Text>
        {!!text && <Text style={styles.words} selectable>{text}</Text>}
        {!!file && kind === 'picture' && <Picture uri={mediaUri(file)} name={name} />}
        {!!file && kind === 'sound' && <Sound uri={mediaUri(file)} />}
        {!!file && kind === 'video' && <Video uri={mediaUri(file)} />}
        {state === 'done' && !!mime && !kind && <Text style={styles.note}>It sent a kind of file this app can't show.</Text>}
        {(going || (coming && !seen?.unfetched)) && (
          <View style={styles.line}>
            <ActivityIndicator />
            <Text style={styles.note}>
              {seen?.away ? "Your home computer can't be reached. Still looking." : coming ? 'Fetching what it made' : state === 'starting' ? 'Starting' : seen?.waiting ? 'Waiting its turn' : 'Running'}
            </Text>
          </View>
        )}
        {going && progress > 0 && <Bar label={name} fraction={progress} />}
        {coming && seen?.unfetched && <Text style={styles.note}>What it made couldn't be fetched. It will be tried again when the app is next opened.</Text>}
        {!!why && <Text style={styles.note}>{why}</Text>}
        {!!text && <View style={styles.line}><Copy text={text} /></View>}
      </View>
      {retold && !(coming && !seen?.unfetched) && <Answer id={run.message} home text={retold.text} thinking="" by={retold.by} />}
    </>
  );
}

function Picture({ uri, name }: { uri: string, name: string }) {
  const styles = useStyles();
  const [size, setSize] = useState({ width: 240, height: 180 });
  const [broken, setBroken] = useState(false);
  if (broken) return <Text style={styles.note}>{BROKEN}</Text>;
  return (
    <Image
      source={{ uri }} accessibilityLabel={`Picture from ${name}`} accessible resizeMode="contain" style={[styles.picture, { maxWidth: size.width, aspectRatio: size.width / size.height }]}
      onLoad={({ nativeEvent: { source: { width, height } } }) => { if (width && height) setSize({ width, height }); }}
      onError={() => setBroken(true)}
    />
  );
}

function Video({ uri }: { uri: string }) {
  const styles = useStyles();
  const player = useVideoPlayer(uri);
  const [begun, setBegun] = useState(false); // until then, iOS's own controls would be out of sight, and it would look like a picture
  const turn = useTurn(player);
  // However it was played: once begun, by iOS's own controls.
  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (isPlaying) void turn.take();
    else turn.done();
  });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  if (status === 'error') return <Text style={styles.note}>{BROKEN}</Text>;
  return (
    <View>
      <VideoView player={player} style={styles.video} nativeControls={begun} contentFit="contain" allowsVideoFrameAnalysis={false} />
      {!begun && (
        <Pressable style={styles.begin} accessibilityRole="button" accessibilityLabel="Play video" onPress={() => { setBegun(true); void turn.take().then(() => player.play()); }}>
          <Text style={styles.mark} allowFontScaling={false}>{'▶︎'}</Text>
        </Pressable>
      )}
    </View>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  ran: { gap: 10, backgroundColor: colour.card, borderRadius: 18, padding: 14 },
  name: { fontSize: 13, fontWeight: '600', color: colour.soft },
  words: { fontSize: 17, lineHeight: 24, color: colour.text },
  note: { flexShrink: 1, fontSize: 15, lineHeight: 20, color: colour.soft },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  picture: { width: '100%', borderRadius: 10 },
  video: { width: '100%', aspectRatio: 16 / 9, borderRadius: 10, overflow: 'hidden', backgroundColor: 'black' },
  begin: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 64, height: 64, borderRadius: 32, overflow: 'hidden', backgroundColor: 'rgba(0, 0, 0, 0.6)', color: 'white', fontSize: 28, lineHeight: 64, textAlign: 'center' },
}));
