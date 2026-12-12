// Now and then the daemon looks up and says something in a bubble: one to three symbols, each on its note, then their chord. A 📣 shimmers
// when it has news, and a tap says it in its own voice; a speech key bobs when it has words to say, made on the Tiiny before it shows. ✕
// closes it. All words DRAFT.
import { useEffect, useState } from 'react';
import { Animated, AppState, Easing, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { ahead, heardBy, noteHeard, noteShown, showing, wasClosed, type Bubble, type Heard } from '../daemons/bubbles';
import type { Daemon } from '../daemons/catalog';
import { talkWith } from '../daemons/talk';
import type { Gateway } from '../net/gateway';
import { chats, keep } from '../store/db';
import type { Settings } from '../store/settings';
import { themed } from '../theme/use';
import { chime, EMOJI_MS, say, stopBubble, voiceAhead, voiceOf } from '../voice/bubbles';
import { Sheet } from './Sheet';

const PAPER = '#fbf8ef';
const INK = '#1b1a22';
const LOOK_MS = 4 * 60_000; // looked at again this often, and at each bubble's edges
const AHEAD_H = 3; // voices made for this far ahead

const lastSaid = (daemon: Daemon): number | null => {
  const thread = talkWith(chats, daemon);
  return thread ? chats.messages(thread.id).at(-1)?.at ?? null : null;
};

/** The bubble to show now, if any, and that it was shown. `up`: the daemon's chat is on screen. */
export function useBubble(daemon: Daemon, gateway: Gateway, settings: Settings, up: boolean): Shown | null {
  const [now, setNow] = useState(() => Date.now());
  const [, setMade] = useState(0);
  const [closed, setClosed] = useState(0);

  const list = ahead(daemon, new Date(now), lastSaid(daemon), AHEAD_H);
  const voiced = (b: Bubble) => voiceOf(b, daemon, settings) !== null;
  const bubble = up ? showing(list, new Date(now), (id) => wasClosed(keep, id), voiced) : null;

  // looked at again: every few minutes, at the next edge, and when the app comes back
  useEffect(() => {
    if (!up) return;
    const next = list.flatMap((b) => [Date.parse(b.from), Date.parse(b.until)]).filter((t) => t > now);
    const wait = Math.min(LOOK_MS, ...next.map((t) => t - now + 250));
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1000, wait));
    const back = AppState.addEventListener('change', (s) => { if (s === 'active') setNow(Date.now()); });
    return () => { clearTimeout(timer); back.remove(); };
  }, [up, now, closed]);

  // its words made ahead, on the Tiiny, before a speech key or a 📣 shows
  useEffect(() => {
    if (!up) return;
    void voiceAhead(gateway, settings, daemon, list.filter((b) => b.text), () => setMade((n) => n + 1));
  }, [up, now, daemon.id, settings.models.voice]);

  useEffect(() => {
    if (bubble) noteShown(keep, bubble, new Date(), voiced(bubble));
  }, [bubble?.id]);

  useEffect(() => {
    const id = bubble?.id;
    return () => { if (id) stopBubble(); };
  }, [bubble?.id]);

  return bubble && { ...bubble, close: () => { noteHeard(keep, bubble.id, 'closed'); setClosed((n) => n + 1); } };
}

type Shown = Bubble & { close?: () => void };

/** A symbol popping in on its beat. */
function Symbol({ e, i, size }: { e: string, i: number, size: number }) {
  const [s] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.sequence([Animated.delay(i * EMOJI_MS + 120), Animated.spring(s, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true })]).start();
  }, [s, i]);
  return <Animated.Text allowFontScaling={false} style={{ fontSize: size, transform: [{ scale: s }], opacity: s.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }) }}>{e}</Animated.Text>;
}

/** 📣 while its words wait: a slow glow and a lift, over and over. */
function Shimmer({ size, on, onPress }: { size: number, on: boolean, onPress: () => void }) {
  const [t] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!on) return t.setValue(0);
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(t, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(t, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [on, t]);
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" accessibilityLabel={on ? 'Hear the announcement' : 'Read the announcement'}>
      <View>
        <Animated.View
          style={{
            position: 'absolute', left: -size * 0.25, top: -size * 0.2, width: size * 1.5, height: size * 1.5, borderRadius: size, backgroundColor: '#ffd34d',
            opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0, on ? 0.55 : 0] }),
            transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1.1] }) }],
          }}
        />
        <Animated.Text
          allowFontScaling={false}
          style={{
            fontSize: size,
            transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [1, 1.14] }) }, { rotate: t.interpolate({ inputRange: [0, 1], outputRange: ['-6deg', '6deg'] }) }],
          }}
        >
          📣
        </Animated.Text>
      </View>
    </Pressable>
  );
}

type Props = { b: Shown, daemon: Daemon, settings: Settings, quiet?: boolean };

/** The bubble, up and to the right of where it is drawn: its tail points down and left, at the daemon. */
export function SpeechBubble({ b, daemon, settings, quiet = false }: Props) {
  const [pop] = useState(() => new Animated.Value(0));
  const [words, setWords] = useState<string | null>(b.kind !== 'announce' ? b.text ?? null : null);
  const [going, setGoing] = useState(false);
  const size = 30;
  const dream = b.kind === 'dream';
  const announce = b.kind === 'announce';
  const ready = voiceOf(b, daemon, settings) !== null;
  useEffect(() => {
    Animated.spring(pop, { toValue: 1, friction: 5, tension: 120, useNativeDriver: true }).start();
    if (!quiet) chime(b);
  }, [b.id]);
  const close = () => {
    setGoing(true);
    stopBubble();
    Animated.timing(pop, { toValue: 0, duration: 220, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(() => b.close?.());
  };
  const tell = () => {
    if (b.text) setWords(b.text);
    if (say(b, daemon, settings)) noteHeard(keep, b.id, 'played');
    else chime(b, true);
  };
  const symbols = announce ? b.emoji.slice(1) : b.emoji;
  return (
    <Animated.View
      pointerEvents={going ? 'none' : 'box-none'}
      style={{
        opacity: pop, maxWidth: 260,
        transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) }, { translateY: pop.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
      }}
    >
      <Pressable
        onPress={announce ? tell : () => chime(b, true)}
        accessibilityRole="button" accessibilityLabel={`${daemon.name} says: ${b.meaning}${words ? `. ${words}` : ''}`}
        style={[styles.bubble, dream && styles.dream]}
      >
        <View style={styles.symbols}>
          {announce && <Shimmer size={size} on={ready} onPress={tell} />}
          {symbols.map((e, i) => <Symbol key={`${b.id}-${i}`} e={e} i={i + (announce ? 1 : 0)} size={size} />)}
        </View>
        {words ? <Text style={styles.words}>{words}</Text> : null}
      </Pressable>
      <Pressable onPress={close} hitSlop={12} style={styles.x} accessibilityRole="button" accessibilityLabel="Close">
        <Text allowFontScaling={false} style={styles.xText}>✕</Text>
      </Pressable>
      {dream ? (
        <>
          <View style={[styles.puff, { left: -6, bottom: -10, width: 12, height: 12 }]} />
          <View style={[styles.puff, { left: -16, bottom: -20, width: 7, height: 7 }]} />
        </>
      ) : <View style={styles.tail} />}
    </Animated.View>
  );
}

/** The speech key: it has something to say, and its voice is on this phone already, so a tap and it says it. */
export function SpeakKey({ b, daemon, settings }: Props) {
  const [bob] = useState(() => new Animated.Value(0));
  const [ring] = useState(() => new Animated.Value(0));
  const [pop] = useState(() => new Animated.Value(0));
  const [said, setSaid] = useState(false);
  useEffect(() => {
    Animated.spring(pop, { toValue: 1, friction: 5, useNativeDriver: true }).start();
    chime(b);
    const a = Animated.loop(Animated.sequence([
      Animated.timing(bob, { toValue: -5, duration: 700, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(bob, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    const r = Animated.loop(Animated.timing(ring, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    a.start();
    r.start();
    return () => { a.stop(); r.stop(); };
  }, [b.id]);
  if (said) return <SpeechBubble b={{ ...b, kind: 'wish', emoji: ['💬'] }} daemon={daemon} settings={settings} quiet />;
  const press = () => {
    if (!say(b, daemon, settings)) return;
    noteHeard(keep, b.id, 'played');
    setSaid(true);
  };
  return (
    <Animated.View style={{ opacity: pop, transform: [{ translateY: bob }, { scale: pop }] }}>
      <Animated.View
        pointerEvents="none"
        style={[styles.ring, { opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }), transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }] }]}
      />
      <Pressable onPress={press} accessibilityRole="button" accessibilityLabel={`${daemon.name} has something to say. Hear it`} style={styles.key}>
        <Text allowFontScaling={false} style={{ fontSize: 26 }}>💬</Text>
        <Text allowFontScaling={false} style={styles.play}>▶</Text>
      </Pressable>
    </Animated.View>
  );
}

/** Whichever it is. */
export function Said(props: Props) {
  return props.b.kind === 'speak' ? <SpeakKey key={props.b.id} {...props} /> : <SpeechBubble key={props.b.id} {...props} />;
}

const WHEN = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

/** What it has said in bubbles, newest first: a tap on the symbols plays their chord again, and its words if they are kept. */
export function BubblesSheet({ up, daemon, settings, onClose }: { up: boolean, daemon: Daemon, settings: Settings, onClose: () => void }) {
  const look = useLook();
  const list: Heard[] = up ? heardBy(keep, daemon) : [];
  return (
    <Sheet title={`${daemon.name} said`} up={up} onClose={() => { stopBubble(); onClose(); }}>
      <FlatList
        data={list}
        keyExtractor={(h) => h.id}
        contentContainerStyle={look.list}
        ListEmptyComponent={<Text style={look.empty}>Nothing yet. Now and then {daemon.name} looks up and says something in a bubble; each is kept here.</Text>}
        renderItem={({ item: h }) => {
          const voice = voiceOf(h, daemon, settings) !== null;
          return (
            <View style={look.row}>
              <Pressable onPress={() => chime(h, true)} accessibilityRole="button" accessibilityLabel={`${h.meaning}. Hear its chord`} style={look.emoji}>
                <Text allowFontScaling={false} style={look.emojiText}>{h.emoji.join(' ')}</Text>
              </Pressable>
              <View style={look.about}>
                <Text style={look.meaning}>{h.meaning}</Text>
                {h.text ? <Text style={look.text}>{h.text}</Text> : null}
                <Text style={look.when}>{WHEN.format(new Date(h.seen))}{h.closed ? ' · closed' : ''}{h.played ? ' · heard' : ''}</Text>
                {voice && (
                  <Pressable onPress={() => say(h, daemon, settings)} accessibilityRole="button" hitSlop={6}>
                    <Text style={look.again}>▶ HEAR IT AGAIN</Text>
                  </Pressable>
                )}
              </View>
            </View>
          );
        }}
      />
    </Sheet>
  );
}

const useLook = themed((colour) => StyleSheet.create({
  list: { padding: 20, paddingTop: 4, gap: 14 },
  empty: { color: colour.soft, fontSize: 15, lineHeight: 21 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  emoji: { backgroundColor: PAPER, borderRadius: 14, borderWidth: 2, borderColor: INK, paddingHorizontal: 10, paddingVertical: 6, minWidth: 64, alignItems: 'center' },
  emojiText: { fontSize: 22 },
  about: { flex: 1, gap: 2 },
  meaning: { color: colour.text, fontSize: 15, fontWeight: '600' },
  text: { color: colour.text, fontSize: 15, lineHeight: 20 },
  when: { color: colour.soft, fontSize: 12 },
  again: { color: colour.tint, fontSize: 13, fontWeight: '700', letterSpacing: 0.5, marginTop: 4 },
}));

const styles = StyleSheet.create({
  bubble: {
    backgroundColor: PAPER, borderRadius: 18, borderWidth: 2, borderColor: INK, minWidth: 64, paddingVertical: 8, paddingLeft: 12, paddingRight: 28,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 3 },
  },
  dream: { backgroundColor: 'rgba(251,248,239,0.86)', borderStyle: 'dashed' },
  symbols: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  words: { marginTop: 6, color: INK, fontSize: 14, lineHeight: 19 },
  x: { position: 'absolute', right: 6, top: 6, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(27,26,34,0.08)' },
  xText: { color: INK, fontSize: 11, fontWeight: '800', lineHeight: 13 },
  tail: { position: 'absolute', left: 14, bottom: -7, width: 14, height: 14, backgroundColor: PAPER, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: INK, transform: [{ rotate: '-45deg' }] },
  puff: { position: 'absolute', borderRadius: 10, backgroundColor: PAPER, borderWidth: 2, borderColor: INK },
  ring: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, borderRadius: 24, borderWidth: 2, borderColor: '#ffd34d' },
  key: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: PAPER, borderRadius: 24, borderWidth: 2, borderColor: INK, paddingHorizontal: 12, paddingVertical: 6 },
  play: { color: INK, fontSize: 13, fontWeight: '800' },
});
