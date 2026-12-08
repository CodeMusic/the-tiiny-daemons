// A conversation's messages, the end of them kept in view. All words DRAFT.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { answers } from '../chat/running';
import { chats } from '../store/db';
import { hush } from '../voice/running';
import { Action, Answer, Arriving, Said } from './Bubble';
import { Small } from './parts';
import { Ran } from './Ran';

const AT_ONCE = 30; // messages drawn, until earlier ones are asked for
const NEAR = 40; // this close to the end is at it
const CUT_OFF = 'This answer was cut off.';

type Props = { thread: number | null, rounds: number, onRetry: () => void };

/** Draws no message again but those that changed; `rounds` is new whenever one has. */
export function Messages({ thread, rounds, onRetry }: Props) {
  const list = useRef<ScrollView>(null);
  const [most, setMost] = useState(AT_ONCE);
  const follow = useFollow(list);

  // The newest retry, behind a function that stays the same, so that messages already drawn are left alone.
  const latest = useRef(onRetry);
  useEffect(() => { latest.current = onRetry; });
  const retry = useCallback(() => {
    follow.begin();
    latest.current();
  }, []);

  useEffect(() => hush, [thread]); // another conversation, and the last is left

  const all = useMemo(() => (thread === null ? [] : chats.messages(thread)), [thread, rounds]);
  const ran = useMemo(() => new Map(thread === null ? [] : chats.runs(thread).map((r) => [r.message, r])), [thread, rounds]);
  const songs = useMemo(() => new Map(thread === null ? [] : chats.songs(thread).map((s) => [s.message, s])), [thread, rounds]);
  const retold = useMemo(() => new Map(thread === null ? [] : chats.retold(thread).map((r) => [r.message, r])), [thread, rounds]);
  const live = thread === null ? null : answers.live(thread);
  const last = all.at(-1);
  const newest = all.findLast((m) => m.role === 'user' || m.role === 'asked')?.id;
  useEffect(() => { follow.begin(); }, [newest]); // something was said: go to it

  return (
    <ScrollView ref={list} style={styles.all} contentContainerStyle={styles.inside} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" scrollEventThrottle={16} {...follow.props}>
      {!all.length && <Small>Say something to your Tiiny.</Small>}
      {all.length > most && <View style={styles.earlier}><Action label="Show earlier messages" onPress={() => { follow.end(); setMost(most + AT_ONCE); }} /></View>}
      {all.slice(-most).map((m) => {
        if (m.role === 'user' || m.role === 'asked') return <Said key={m.id} text={m.text} />;
        if (m.role === 'ran') return <Ran key={m.id} text={m.text} run={ran.get(m.id)!} retold={retold.get(m.id)} song={songs.get(m.id)} />;
        if (m.id === live?.id) return <Arriving key={m.id} thread={m.thread} />;
        return (
          <Answer
            key={m.id} id={m.id} text={m.text} thinking={m.thinking} by={m.by}
            why={m.state === 'partial' ? answers.why(m.id) ?? CUT_OFF : null}
            onRetry={m.state === 'partial' && m === last ? retry : null}
          />
        );
      })}
    </ScrollView>
  );
}

/** Keeps the end in view as words come, but only while the reader is there; scrolling back up is left alone. */
function useFollow(list: React.RefObject<ScrollView | null>) {
  const at = useRef({ following: true, dragging: false, y: 0 }).current;
  const follow = useMemo(() => {
    const go = () => { if (at.following && !at.dragging) list.current?.scrollToEnd({ animated: false }); };
    const released = () => { at.dragging = false; };
    return {
      begin: () => { at.following = true; go(); },
      end: () => { at.following = false; },
      go,
      props: {
        onContentSizeChange: go,
        onLayout: go,
        onScrollBeginDrag: () => { at.dragging = true; },
        onScrollEndDrag: released,
        onScrollToTop: () => { at.following = false; },
        onScroll: ({ nativeEvent: { contentOffset: { y }, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
          if (y + layoutMeasurement.height >= contentSize.height - NEAR) at.following = true;
          else if (y < at.y) at.following = false; // moved up: only a reader does that
          at.y = y;
        },
      },
    };
  }, []);
  useEffect(() => {
    const up = Keyboard.addListener('keyboardDidShow', follow.go); // onLayout alone is told before there is room to scroll
    return () => up.remove();
  }, [follow]);
  return follow;
}

const styles = StyleSheet.create({
  all: { flex: 1 },
  earlier: { alignItems: 'center' },
  inside: { padding: 16, gap: 18 },
});
