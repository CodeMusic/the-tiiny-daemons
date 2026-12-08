// The CHAT tab: one conversation at a time, its answers as they arrive. All words DRAFT.
import { useMemo, useState, useSyncExternalStore } from 'react';
import { KeyboardAvoidingView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { answers, regular } from '../chat/running';
import { systemMessage, titleOf } from '../chat/turns';
import { runs } from '../commands/running';
import { chats, clips } from '../store/db';
import { themed } from '../theme/use';
import { Action } from './Bubble';
import { ModelButton, ModelMissing, ModelSheet, ThreadsSheet } from './ChatSheets';
import { Composer } from './Composer';
import { Messages } from './Messages';
import { speaker } from '../voice/running';
import { SpeaksHere } from './speaks';
import { useRounds, useTalk, type ChatProps } from './useTalk';
import { useVoice, VoiceNotice } from './Voice';

const MODE = 'regular';

export function Chat(props: ChatProps) {
  const styles = useStyles();
  const thread = useSyncExternalStore(regular.subscribe, regular.id);
  const [sheet, setSheet] = useState<'threads' | 'model' | null>(null);
  const [deletes, setDeletes] = useState(0);
  const rounds = useRounds();
  const { top } = useSafeAreaInsets();

  const { answering, send, stop, retry, forgetModel, model } = useTalk({
    ...props, thread, daemon: '', gate: regular.gate,
    system: () => ({ system: systemMessage(props.settings) }),
    begin: (words, newModel) => {
      const here = thread !== null && chats.thread(thread) ? thread : null; // it may have been deleted since Send was pressed
      return here ?? chats.newThread({ mode: MODE, title: titleOf(words), model: newModel });
    },
    onSaid: regular.set,
  });
  const speak = useVoice(props.gateway, props.settings, model.models, null);
  const threads = useMemo(() => (sheet === 'threads' ? chats.threads(MODE) : []), [sheet, rounds, deletes]);

  const open = (id: number | null) => {
    regular.set(id);
    forgetModel();
    setSheet(null);
  };

  const remove = (id: number) => {
    answers.stop(id);
    if (id === thread) speaker.stop();
    runs.forget(id);
    clips.tidy();
    if (id === thread) regular.set(null);
    setDeletes((n) => n + 1);
  };

  const pickModel = () => {
    model.look();
    setSheet('model');
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.all}>
      <View style={[styles.head, { paddingTop: top + 4 }]}>
        <Action label="Chats" name="Conversations" onPress={() => setSheet('threads')} />
        <ModelButton {...model} onPress={pickModel} />
        <Action label="New" name="New conversation" onPress={() => open(null)} />
      </View>
      <ModelMissing chosen={model.chosen} onPress={pickModel} />

      <SpeaksHere value={speak}><Messages key={thread ?? 'new'} thread={thread} rounds={rounds} onRetry={retry} /></SpeaksHere>
      {thread !== null && <VoiceNotice gateway={props.gateway} settings={props.settings} daemon={null} up={props.up} />}

      <Composer at={() => `regular ${regular.id() ?? 'new'}`} answering={answering} onSend={send} onStop={stop} />

      <ThreadsSheet up={sheet === 'threads'} threads={threads} here={thread} onOpen={open} onDelete={remove} onClose={() => setSheet(null)} />
      <ModelSheet up={sheet === 'model'} {...model} onClose={() => setSheet(null)} />
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  all: { flex: 1 },
  head: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 6, backgroundColor: colour.card,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colour.line,
  },
}));
