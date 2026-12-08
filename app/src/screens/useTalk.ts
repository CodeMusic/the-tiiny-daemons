// What a chat does, whoever it is with: the model, what Send does, and the answers. All words DRAFT.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, AppState } from 'react-native';

import phoneMind from '../../modules/phone-mind';
import type { How } from '../chat/answers';
import { answers } from '../chat/running';
import { thinkingSwitch } from '../chat/thinking';
import { canSwitchThinking, chooseModel } from '../chat/turns';
import { PHONE_COMMANDS, runCommand, sendTyped, SONG_COMMAND, usable, type Choice, type Command, type Typed } from '../commands/run';
import { runs } from '../commands/running';
import { fits } from '../commands/match';
import type { AskMind } from '../minds/ask';
import { askMinds } from '../minds/chain';
import type { Gateway, HomeCommand, Model } from '../net/gateway';
import { chats, keep } from '../store/db';
import type { Settings } from '../store/settings';
import { hush } from '../voice/running';
import type { BeginSong } from './FullSong';

export type ChatProps = { gateway: Gateway, settings: Settings, commands: HomeCommand[] | null, up: boolean };
type Options = ChatProps & {
  thread: number | null;
  /** The daemon being talked with, or "". */
  daemon: string;
  /** Busy while something is being sent: the same one each time. */
  gate: { busy: boolean };
  /** Who answers, as of now. */
  system: () => Pick<How, 'system' | 'shortSystem'>;
  /** The conversation to say this in, begun if need be, with this model if it is. */
  begin: (words: Typed, model: string) => number;
  /** Settles on a song that was asked for: what begins it, or null if it is thought better of. */
  song?: (asked: { text: string, given: string }) => Promise<BeginSong | null>;
  /** It has been said there. */
  onSaid: (thread: number) => void;
  /** It has been answered, and shown. `ask` is the quick thinking model, and goes nowhere that the message itself might not have. */
  onAnswered?: (ask: AskMind, said: string, answered: string) => void;
};

export function useTalk({ gateway, settings, commands, up, thread, daemon, gate, system, begin, song, onSaid, onAnswered }: Options) {
  const [newModel, setNewModel] = useState(''); // for a conversation not begun yet
  const [picks, setPicks] = useState(0);
  const [thinkingOn, setThinkingOn] = useState(thinkingSwitch(keep, daemon).on);
  const { models, away, look } = useModels(gateway, up);
  const awake = useAwake();
  useEffect(() => (up && awake && thread !== null ? runs.look(thread, gateway) : undefined), [up, awake, thread, gateway]);

  const own = useMemo(() => (thread === null ? newModel : chats.thread(thread)?.model ?? ''), [thread, newModel, picks]);
  const chosen = chooseModel(models, own, settings.models.quick);
  const switchable = canSwitchThinking(models?.find((m) => m.id === chosen.id));
  const answering = thread !== null && answers.live(thread) !== null;

  const how = (): How => {
    const ask = askMinds(gateway, settings.away, phoneMind);
    const usual = chooseModel(models, '', settings.models.quick);
    const quick = usual.missing ? chosen.id : usual.id;
    const thinking = canSwitchThinking(models?.find((m) => m.id === quick)) ? false : undefined;
    return {
      ask,
      ...system(),
      model: chosen.id,
      thinking: switchable ? thinkingOn : undefined,
      onAnswered: onAnswered && ((said, answered) => onAnswered((question, ...rest) => ask({ ...question, model: quick, thinking }, ...rest), said, answered)),
    };
  };

  const say = (words: Typed, into: (to: number) => void) => {
    const to = begin(words, newModel);
    hush(); // it is the person's turn to speak
    into(to);
    onSaid(to);
  };

  // The one way to a command: what was typed in the box, when Send is pressed.
  const send = async (words: Typed): Promise<boolean> => {
    if (answering) return false;
    const now = (home: HomeCommand[] | null) => usable(home, settings.commandsOff, PHONE_COMMANDS, !!song);
    let settled: BeginSong | null = null;
    const ask = async (command: Command, said: Typed): Promise<Choice> => {
      const choice = await askFirst(command, said);
      if (choice !== 'run' || command.id !== SONG_COMMAND.id) return choice;
      settled = await song?.({ text: said, given: fits(command, said) ?? '' }) ?? null;
      return settled ? 'run' : 'cancel';
    };
    try {
      return await sendTyped(words, {
        commands: now(commands),
        fresh: async () => now(await gateway.commands()),
        gate,
        ask,
        chat: (said) => say(said, (to) => answers.send(to, said, how())),
        run: (command, said) => say(said, (to) => runCommand(command, said, { thread: to, daemon, gateway, runs, song: () => settled?.(to, said) })),
      });
    } catch {
      Alert.alert('Not sent', "This iPhone couldn't keep your message. Check that it has room left.");
      return false;
    }
  };

  const choose = (id: string) => {
    if (thread === null) setNewModel(id);
    else chats.setModel(thread, id);
    setPicks((n) => n + 1);
  };

  const think = (on: boolean) => {
    setThinkingOn(on);
    thinkingSwitch(keep, daemon).set(on);
  };

  return {
    answering, send,
    stop: () => { if (thread !== null) answers.stop(thread); },
    retry: () => { if (thread !== null && !gate.busy) answers.retry(thread, how()); },
    forgetModel: () => setNewModel(''),
    /** For the model's button and sheet. `thinking` null: this model has no such switch. */
    model: { models, away, chosen, look, choose, think, thinking: switchable ? thinkingOn : null },
  };
}

/** New whenever an answer or a command begins or ends, anywhere. */
export function useRounds(): number {
  return useSyncExternalStore(answers.subscribe, answers.rounds) + useSyncExternalStore(runs.subscribe, runs.rounds);
}

const askFirst = (command: Command, said: string): Promise<Choice> => new Promise((tell) => {
  const letters = Array.from(said);
  const mine = 'run' in command; // the app's own
  Alert.alert(mine ? `${command.name}?` : 'Run a command?', `“${letters.slice(0, 160).join('')}${letters.length > 160 ? '…' : ''}”`, [
    { text: mine ? command.name : `Run ${command.name}`, onPress: () => tell('run') },
    { text: 'Just chat', onPress: () => tell('chat') },
    { text: 'Cancel', style: 'cancel', onPress: () => tell('cancel') },
  ]);
});

/** Whether the app is on the screen. */
function useAwake(): boolean {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    const change = AppState.addEventListener('change', (state) => { if (state !== 'inactive') setAwake(state === 'active'); });
    return () => change.remove();
  }, []);
  return awake;
}

/** The Tiiny's models: looked for on coming to this tab (another may have loaded one), on coming back to the app, and when asked. `models` is null until once found. */
function useModels(gateway: Gateway, up: boolean) {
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
  useEffect(() => { if (up) look(); }, [look, up]);
  useEffect(() => {
    const back = AppState.addEventListener('change', (state) => { if (state === 'active') look(); });
    return () => back.remove();
  }, [look]);
  return { models, away, look };
}
