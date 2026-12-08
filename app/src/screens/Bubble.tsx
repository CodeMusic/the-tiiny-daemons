// One message: what was said, or an answer, whole or still arriving. All words DRAFT.
import * as Clipboard from 'expo-clipboard';
import { memo, use, useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { blocks, spans, type Block } from '../chat/blocks';
import { ANSWER, saidBy, YOU } from '../chat/who';
import { answers } from '../chat/running';
import { byline } from '../minds/chain';
import { themed, useColour } from '../theme/use';
import { sayable } from '../voice/words';
import { FacesHere } from './faces';
import { SPEAK, SpeakButton, STOP, useSpeaking, useSpokenNote } from './SpeakButton';
import { SpeaksHere } from './speaks';

const GAP = 8; // between somebody and what they say

export const Said = memo(function Said({ text }: { text: string }) {
  const styles = useStyles();
  const faces = use(FacesHere);
  const bubble = <View style={styles.said}><Text style={styles.saidText} selectable accessibilityLabel={saidBy(YOU, text)}>{text}</Text></View>;
  return faces ? <View style={[styles.line, styles.mine]}>{bubble}{faces.mine}</View> : bubble;
});

type AnswerProps = {
  /** The message it is. */
  id?: number;
  /** It must not leave home, even to be spoken. */
  home?: boolean;
  text: string;
  thinking: string;
  by: string;
  arriving?: boolean;
  /** Why it stopped short, if it did. */
  why?: string | null;
  onRetry?: (() => void) | null;
};

export const Answer = memo(function Answer({ id, home = false, text, thinking, by, arriving, why, onRetry }: AnswerProps) {
  const styles = useStyles();
  const pieces = blocks(text);
  const who = byline(by);
  // A piece is made anew once it is done with: iOS now and then leaves one that grew drawn at an earlier size.
  const key = (i: number) => (arriving && i === pieces.length - 1 ? 'growing' : i);
  const faces = use(FacesHere);
  const name = faces?.name ?? ANSWER;
  const speaks = use(SpeaksHere);
  const speak = speaks && id !== undefined && !arriving && text.trim() ? () => speaks({ id, text, home }) : null;
  const spoken = useSpokenNote(id);
  const beside = faces && { marginLeft: faces.size + GAP };
  const said = (
    <>
      {pieces.map((b, i) => <Piece key={key(i)} code={b.code} text={b.text} theirs={!!faces} who={i ? undefined : name} />)}
      {arriving && !text && <ActivityIndicator style={styles.wait} accessibilityLabel={faces ? sayable(`${name} is answering`) : 'Answering'} />}
    </>
  );
  return (
    <View style={styles.answer}>
      {!!thinking && <View style={beside}><Thinking text={thinking} going={!!arriving && !text} /></View>}
      {faces ? <View style={styles.line}>{faces.theirs}{(arriving || !!text.trim()) && <View style={styles.theirs}>{said}</View>}{speak && <SpeakButton id={id!} onPress={speak} />}</View> : said}
      {(!arriving || who) && (
        <View style={[styles.after, beside]}>
          {!arriving && why && <Text style={styles.why}>{why}</Text>}
          {who && <Text style={styles.by}>{who}</Text>}
          {spoken && <Text style={styles.by}>{spoken}</Text>}
          {!arriving && (
            <View style={styles.actions}>
              {!!text && <Copy text={text} />}
              {speak && !faces && <Speak id={id!} onPress={speak} />}
              {onRetry && <Action label="Try again" onPress={onRetry} />}
            </View>
          )}
        </View>
      )}
    </View>
  );
});

/** The answer arriving in this conversation. It alone is drawn again as the words come. */
export function Arriving({ thread }: { thread: number }) {
  const live = useSyncExternalStore(answers.subscribe, () => answers.live(thread));
  return live && <Answer text={live.text} thinking={live.thinking} by={live.by} arriving />;
}

/** `who`: VoiceOver says whose it is. The first piece of an answer has that; the rest follow it. */
const Piece = memo(function Piece({ code, text, theirs, who }: Block & { theirs: boolean, who?: string }) {
  const styles = useStyles();
  const label = who && saidBy(who, text);
  if (code) return <View style={styles.code}><Text style={styles.codeText} selectable accessibilityLabel={label}>{text}</Text></View>;
  return (
    <Text style={[styles.words, theirs && styles.theirWords]} selectable accessibilityLabel={label}>
      {spans(text).map((s, i) => (s.bold ? <Text key={i} style={styles.bold}>{s.text}</Text> : s.text))}
    </Text>
  );
});

function Thinking({ text, going }: { text: string, going: boolean }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.thinking}>
      <Action label={`${going ? 'Thinking…' : 'Thinking'} ${open ? '▾' : '▸'}`} name="Thinking" open={open} onPress={() => setOpen(!open)} />
      {open && <Text style={styles.thought} selectable>{text.trim()}</Text>}
    </View>
  );
}

function Speak({ id, onPress }: { id: number, onPress: () => void }) {
  const colour = useColour();
  const doing = useSpeaking(id);
  return (
    <>
      <Action label={doing ? STOP : SPEAK} onPress={onPress} />
      {doing === 'making' && <ActivityIndicator color={colour.tint} />}
    </>
  );
}

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(timer);
  }, [done]);
  return <Action label={done ? 'Copied' : 'Copy'} onPress={() => { Clipboard.setStringAsync(text).then(() => setDone(true), () => {}); }} />;
}

type ActionProps = { label: string, name?: string, open?: boolean, off?: boolean, bad?: boolean, onPress: () => void };

export function Action({ label, name = label, open, off, bad, onPress }: ActionProps) {
  const styles = useStyles();
  const colour = useColour();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ expanded: open, disabled: !!off }} disabled={off} hitSlop={6}
      onPress={onPress} style={({ pressed }) => [styles.action, (pressed || off) && styles.pressed]}
    >
      <Text style={[styles.actionText, bad && { color: colour.bad }]}>{label}</Text>
    </Pressable>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  said: { alignSelf: 'flex-end', maxWidth: '85%', flexShrink: 1, backgroundColor: colour.mine, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  saidText: { fontSize: 17, lineHeight: 22, color: colour.mineText },
  line: { flexDirection: 'row', alignItems: 'flex-end', gap: GAP },
  mine: { justifyContent: 'flex-end' },
  theirs: { flexShrink: 1, gap: 10, backgroundColor: colour.theirs, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  theirWords: { color: colour.theirsText },
  answer: { gap: 10 },
  after: { gap: 10 },
  words: { fontSize: 17, lineHeight: 24, color: colour.text },
  bold: { fontWeight: '700' },
  code: { backgroundColor: colour.fill, borderRadius: 10, padding: 12 },
  codeText: { fontFamily: 'Menlo', fontSize: 14, lineHeight: 20, color: colour.text },
  thinking: { gap: 6, alignItems: 'flex-start' },
  thought: { fontSize: 15, lineHeight: 21, color: colour.soft, borderLeftWidth: 2, borderLeftColor: colour.line, paddingLeft: 10 },
  wait: { alignSelf: 'flex-start' },
  why: { fontSize: 15, lineHeight: 20, color: colour.soft },
  by: { fontSize: 13, color: colour.soft },
  actions: { flexDirection: 'row', gap: 20 },
  action: { minHeight: 32, justifyContent: 'center' },
  actionText: { fontSize: 15, color: colour.tint },
  pressed: { opacity: 0.5 },
}));
