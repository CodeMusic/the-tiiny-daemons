// The big picture of a daemon's first meeting, shrinking to its place beside its first line.
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';

import type { Daemon } from '../daemons/catalog';
import { Sprite } from './Sprite';

type Box = { x: number, y: number, size: number };

const MS = 450;
const WAIT_MS = 800; // for its place to be drawn; a command, say, has none

const boxOf = (view: View | null, tell: (box: Box) => void) => view?.measureInWindow((x, y, width) => { if (width) tell({ x, y, size: width }); });

/**
 * `begin` as the first thing is said. From then until `going` is null: `place` goes round the picture it is to become, and hides it,
 * and `going` goes under what is said, over whatever else there is.
 */
export function useShrink(daemon: Daemon, all: RefObject<View | null>, big: RefObject<View | null>) {
  const [from, setFrom] = useState<Box | null>(null);
  const [to, setTo] = useState<Box | null>(null);
  const [calm, setCalm] = useState(false);
  const at = useRef(new Animated.Value(0)).current;
  const small = useRef<View>(null);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setCalm, () => {});
    const change = AccessibilityInfo.addEventListener('reduceMotionChanged', setCalm);
    return () => change.remove();
  }, []);

  useEffect(() => {
    if (!from) return;
    const end = () => { setFrom(null); setTo(null); };
    if (!to) {
      const timer = setTimeout(end, WAIT_MS);
      return () => clearTimeout(timer);
    }
    at.setValue(0);
    const move = Animated.timing(at, { toValue: 1, duration: MS, easing: Easing.inOut(Easing.cubic), useNativeDriver: true });
    move.start(({ finished }) => { if (finished) end(); });
    return () => move.stop();
  }, [from, to, at]);

  const inside = useCallback((view: View | null, tell: (box: Box) => void) =>
    boxOf(all.current, (o) => boxOf(view, (b) => tell({ ...b, x: b.x - o.x, y: b.y - o.y }))), [all]);
  const begin = useCallback(() => { if (!calm) inside(big.current, setFrom); }, [calm, inside, big]);

  const shrinking = from !== null;
  const place = useCallback((face: ReactNode) => (shrinking
    ? <View ref={small} collapsable={false} style={styles.hidden} onLayout={() => inside(small.current, (b) => setTo((was) => was ?? b))}>{face}</View>
    : face), [shrinking, inside]);

  let going: ReactNode = null;
  if (from && !to) going = <View style={[styles.over, { left: from.x, top: from.y }]} pointerEvents="none"><Sprite daemon={daemon} size={from.size} /></View>;
  if (from && to) {
    const between = (a: number, b: number) => at.interpolate({ inputRange: [0, 1], outputRange: [a, b] });
    const middle = (b: Box) => b.size / 2;
    going = (
      <Animated.View
        pointerEvents="none"
        style={[styles.over, {
          left: to.x, top: to.y,
          transform: [
            { translateX: between(from.x + middle(from) - to.x - middle(to), 0) }, { translateY: between(from.y + middle(from) - to.y - middle(to), 0) },
            { scale: between(from.size / to.size, 1) },
          ],
        }]}
      >
        <Sprite daemon={daemon} size={to.size} />
      </Animated.View>
    );
  }
  return { begin, place, going };
}

const styles = StyleSheet.create({
  over: { position: 'absolute' },
  hidden: { opacity: 0 },
});
