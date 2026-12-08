// A sound in a bubble: play, pause, and how far through. All words DRAFT.
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { themed } from '../theme/use';
import { Action } from './Bubble';
import { Bar } from './parts';
import { useTurn } from './useTurn';

export const BROKEN = "This couldn't be shown.";

export function Sound({ uri }: { uri: string }) {
  const styles = useStyles();
  const player = useAudioPlayer(uri);
  const { playing, currentTime, duration, error, didJustFinish, timeControlStatus } = useAudioPlayerStatus(player);
  const turn = useTurn(player);
  useEffect(() => { if (didJustFinish) turn.done(); }, [didJustFinish, turn]);
  const paused = timeControlStatus === 'paused';
  useEffect(() => { if (paused) turn.done(); }, [paused, turn]); // whoever paused it: a call does, too
  const press = async () => {
    if (playing) return player.pause();
    await turn.take();
    if (duration && currentTime >= duration - 0.1) await player.seekTo(0).catch(() => {});
    player.play();
  };
  if (error) return <Text style={styles.note}>{BROKEN}</Text>;
  return (
    <View style={styles.sound}>
      <Action label={playing ? '❚❚' : '▶︎'} name={playing ? 'Pause' : 'Play'} onPress={press} />
      <View style={styles.fill}><Bar label="How far through" fraction={duration ? currentTime / duration : 0} /></View>
      <Text style={styles.time}>{clock(playing || currentTime ? currentTime : duration)}</Text>
    </View>
  );
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const useStyles = themed((colour) => StyleSheet.create({
  note: { flexShrink: 1, fontSize: 15, lineHeight: 20, color: colour.soft },
  fill: { flex: 1 },
  sound: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 44 },
  time: { fontSize: 15, color: colour.soft, fontVariant: ['tabular-nums'] },
}));
