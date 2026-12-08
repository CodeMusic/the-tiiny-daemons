// A value to slide, by a finger across it or a tap; with VoiceOver, by a swipe up or down.
import { useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';

import { themed } from '../theme/use';
import { Small } from './parts';

const THUMB = 26;

type Props = {
  name: string;
  value: number;
  from: number;
  to: number;
  step?: number;
  /** What its two ends are. */
  ends?: [string, string];
  /** How a value is shown. */
  say?: (value: number) => string;
  first?: boolean;
  /** It was let go of, here. */
  onChange: (value: number) => void;
};

export function Slider({ name, value, from, to, step = 1, ends, say = String, first, onChange }: Props) {
  const styles = useStyles();
  const [sliding, setSliding] = useState<number | null>(null);
  const width = useRef(0);
  const kept = Math.min(to, Math.max(from, value));
  const near = (n: number) => Math.min(to, Math.max(from, from + Math.round((n - from) / step) * step)) || 0; // never -0
  const shown = sliding ?? near(kept);
  const part = (shown - from) / (to - from);

  const at = (x: number) => near(from + ((x - THUMB / 2) / Math.max(1, width.current - THUMB)) * (to - from));
  const latest = useRef({ at, kept, onChange, from, to });
  latest.current = { at, kept, onChange, from, to };
  const pan = useMemo(() => {
    const moved = (dx: number) => {
      const { at, kept, from, to } = latest.current;
      return at(THUMB / 2 + ((kept - from) / (to - from)) * (width.current - THUMB) + dx);
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 4 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5, // up and down is for the page
      onPanResponderMove: (_, g) => setSliding(moved(g.dx)),
      onPanResponderRelease: (_, g) => {
        setSliding(null);
        latest.current.onChange(moved(g.dx));
      },
      onPanResponderTerminate: () => setSliding(null),
      onPanResponderTerminationRequest: () => false,
    });
  }, []);

  return (
    <View
      style={[styles.all, !first && styles.line]} accessible accessibilityRole="adjustable" accessibilityLabel={name} accessibilityValue={{ text: say(shown) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent: { actionName } }) => onChange(near(shown + (actionName === 'increment' ? step : -step)))}
    >
      <View style={styles.row}>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.value}>{say(shown)}</Text>
      </View>
      <View {...pan.panHandlers} onLayout={({ nativeEvent: { layout } }) => { width.current = layout.width; }}>
        <Pressable style={styles.touch} onPress={({ nativeEvent: { locationX } }) => onChange(at(locationX))}>
          <View style={styles.track} pointerEvents="none" />
          <View style={styles.run} pointerEvents="none">
            <View style={[styles.thumb, { left: `${part * 100}%` }]} />
          </View>
        </Pressable>
      </View>
      {ends && <View style={styles.row}><Small>{ends[0]}</Small><Small>{ends[1]}</Small></View>}
    </View>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  all: { paddingHorizontal: 14, paddingVertical: 12 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  name: { flexShrink: 1, fontSize: 17, color: colour.text },
  value: { fontSize: 17, color: colour.soft, fontVariant: ['tabular-nums'] },
  touch: { height: 40, justifyContent: 'center' },
  track: { height: 6, borderRadius: 3, backgroundColor: colour.faint, opacity: 0.5 },
  run: { position: 'absolute', left: 0, right: THUMB, top: (40 - THUMB) / 2, height: THUMB },
  thumb: { position: 'absolute', width: THUMB, height: THUMB, borderRadius: THUMB / 2, backgroundColor: colour.tint },
}));
