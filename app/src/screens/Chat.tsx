// The CHAT tab: one conversation at a time, its answers as they arrive. All words DRAFT.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, AppState, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { How } from '../chat/answers';
import { answers } from '../chat/running';
import { canSwitchThinking, chooseModel, systemMessage, thinkers, titleOf } from '../chat/turns';
import { askGateway } from '../minds/ask';
import type { Allow, Gateway, Model } from '../net/gateway';
import { chats, keep } from '../store/db';
import type { Settings } from '../store/settings';
import { colour } from '../theme/theme';
import { Action, Answer, Arriving, Said } from './Bubble';
import { ModelSheet, ThreadsSheet } from './ChatSheets';
import { Small } from './parts';

const THINKING = 'chat-thinking';
const MODE = 'regular';
const AT_ONCE = 30; // messages drawn, until earlier ones are asked for
const NEAR = 40; // this close to the end is at it
const CUT_OFF = 'This answer was cut off.';

const allowed = ({ home, world }: Settings['away']): Allow => (world ? 'world' : home ? 'home' : 'tiiny');

export function Chat({ gateway, settings }: { gateway: Gateway, settings: Settings }) {
  const [thread, setThread] = useState<number | null>(() => chats.threads(MODE)[0]?.id ?? null);
  const [newModel, setNewModel] = useState(''); // for a conversation not begun yet
  const [picks, setPicks] = useState(0);
  const [sheet, setSheet] = useState<'threads' | 'model' | null>(null);
  const [deletes, setDeletes] = useState(0);
  const [draft, setDraft] = useState('');
  const [thinkingOn, setThinkingOn] = useState(() => keep.get(THINKING) === 'yes');
  const { models, away, look } = useModels(gateway);
  const rounds = useSyncExternalStore(answers.subscribe, answers.rounds);
  const { top } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();

  useEffect(() => {
    const leaving = AppState.addEventListener('change', (state) => { if (state !== 'active') answers.save(); });
    return () => leaving.remove();
  }, []);

  const own = useMemo(() => (thread === null ? newModel : chats.thread(thread)?.model ?? ''), [thread, newModel, picks]);
  const chosen = chooseModel(models, own, settings.models.quick);
  const switchable = canSwitchThinking(models?.find((m) => m.id === chosen.id));
  const answering = thread !== null && answers.live(thread) !== null;
  const threads = useMemo(() => (sheet === 'threads' ? chats.threads(MODE) : []), [sheet, rounds, deletes]);

  const how = (): How => ({
    ask: askGateway(gateway, allowed(settings.away)),
    system: systemMessage(settings),
    model: chosen.id,
    thinking: switchable ? thinkingOn : undefined,
  });

  const open = (id: number | null) => {
    setThread(id);
    setNewModel('');
    setSheet(null);
  };

  const send = () => {
    const words = draft.trim();
    if (!words || answering) return;
    try {
      const to = thread ?? chats.newThread({ mode: MODE, title: titleOf(words), model: newModel });
      answers.send(to, words, how());
      setThread(to);
      setDraft('');
    } catch {
      Alert.alert('Not sent', "This iPhone couldn't keep your message. Check that it has room left.");
    }
  };

  const choose = (id: string) => {
    if (thread === null) setNewModel(id);
    else chats.setModel(thread, id);
    setPicks((n) => n + 1);
    setSheet(null);
  };

  const remove = (id: number) => {
    answers.stop(id);
    chats.deleteThread(id);
    if (id === thread) setThread(null);
    setDeletes((n) => n + 1);
  };

  const think = (on: boolean) => {
    setThinkingOn(on);
    keep.set(THINKING, on ? 'yes' : 'no');
  };

  const pickModel = () => {
    look();
    setSheet('model');
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.all}>
      <View style={[styles.head, { paddingTop: top + 4 }]}>
        <Action label="Chats" name="Conversations" onPress={() => setSheet('threads')} />
        <Pressable style={styles.model} accessibilityRole="button" accessibilityLabel={`Model: ${chosen.name || 'none'}`} onPress={pickModel}>
          <Text style={styles.modelName} numberOfLines={1}>{chosen.name || 'Model'} {'▾'}</Text>
          {switchable && thinkingOn && <Text style={styles.modelNote}>thinks first</Text>}
        </Pressable>
        <Action label="New" name="New conversation" onPress={() => open(null)} />
      </View>
      {chosen.missing && (
        <Pressable style={styles.missing} accessibilityRole="button" onPress={pickModel}>
          <Text style={styles.missingText}>
            {chosen.id ? `${chosen.name} isn't loaded on your Tiiny now. Choose another model.` : 'No model that can chat is loaded on your Tiiny.'}
          </Text>
        </Pressable>
      )}

      <Messages key={thread ?? 'new'} thread={thread} rounds={rounds} onRetry={() => { if (thread !== null) answers.retry(thread, how()); }} />

      <View style={styles.foot}>
        <TextInput
          style={[styles.input, !draft && { height: Math.ceil(22 * fontScale) + 18 }]} // emptied, iOS leaves it as tall as it was
          accessibilityLabel="Message" placeholder="Message" placeholderTextColor={colour.faint}
          value={draft} onChangeText={setDraft} multiline
        />
        {answering
          ? <Round label="Stop" mark={'■'} onPress={() => answers.stop(thread)} />
          : <Round label="Send" mark={'↑'} off={!draft.trim()} onPress={send} />}
      </View>

      <ThreadsSheet up={sheet === 'threads'} threads={threads} here={thread} onOpen={open} onDelete={remove} onClose={() => setSheet(null)} />
      <ModelSheet
        up={sheet === 'model'} models={thinkers(models ?? [])} chosen={chosen} away={away} thinking={switchable ? thinkingOn : null}
        onThinking={think} onChoose={choose} onClose={() => setSheet(null)}
      />
    </KeyboardAvoidingView>
  );
}

/** The Tiiny's models: looked for at the start, on coming back to the app, and when asked. `models` is null until once found. */
function useModels(gateway: Gateway) {
  const [models, setModels] = useState<Model[] | null>(null);
  const [away, setAway] = useState(false);
  const current = useRef(gateway);
  const look = useCallback(() => {
    current.current = gateway;
    const mine = () => current.current === gateway;
    gateway.models().then(
      (found) => { if (mine()) { setModels(found); setAway(false); } },
      () => { if (mine()) setAway(true); },
    );
  }, [gateway]);
  useEffect(() => {
    look();
    const back = AppState.addEventListener('change', (state) => { if (state === 'active') look(); });
    return () => back.remove();
  }, [look]);
  return { models, away, look };
}

function Messages({ thread, rounds, onRetry }: { thread: number | null, rounds: number, onRetry: () => void }) {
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

  const all = useMemo(() => (thread === null ? [] : chats.messages(thread)), [thread, rounds]);
  const live = thread === null ? null : answers.live(thread);
  const last = all.at(-1);
  const newest = all.findLast((m) => m.role === 'user')?.id;
  useEffect(() => { follow.begin(); }, [newest]); // something was said: go to it

  return (
    <ScrollView ref={list} style={styles.all} contentContainerStyle={styles.inside} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" scrollEventThrottle={16} {...follow.props}>
      {!all.length && <Small>Say something to your Tiiny.</Small>}
      {all.length > most && <View style={styles.earlier}><Action label="Show earlier messages" onPress={() => { follow.end(); setMost(most + AT_ONCE); }} /></View>}
      {all.slice(-most).map((m) => {
        if (m.role === 'user') return <Said key={m.id} text={m.text} />;
        if (m.id === live?.id) return <Arriving key={m.id} thread={m.thread} />;
        return (
          <Answer
            key={m.id} text={m.text} thinking={m.thinking} by={m.by}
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

function Round({ label, mark, off, onPress }: { label: string, mark: string, off?: boolean, onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!off }} disabled={off} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [styles.round, (pressed || off) && styles.faded]}
    >
      <Text style={styles.mark} allowFontScaling={false}>{mark}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  all: { flex: 1 },
  head: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 6, backgroundColor: colour.card,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colour.line,
  },
  model: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  modelName: { fontSize: 17, fontWeight: '600', color: colour.text },
  modelNote: { fontSize: 12, color: colour.soft },
  missing: { paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colour.card, borderLeftWidth: 4, borderLeftColor: colour.warn },
  missingText: { fontSize: 15, lineHeight: 20, color: colour.text },
  earlier: { alignItems: 'center' },
  inside: { padding: 16, gap: 18 },
  foot: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colour.page,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line,
  },
  input: { flex: 1, maxHeight: 130, backgroundColor: colour.card, color: colour.text, fontSize: 17, borderRadius: 20, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9 },
  round: { width: 36, height: 36, borderRadius: 18, marginBottom: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colour.tint },
  faded: { opacity: 0.4 },
  mark: { fontSize: 18, fontWeight: '700', color: colour.onTint },
});
