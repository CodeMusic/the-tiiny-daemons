// The SETTINGS tab. Everything is kept as it is changed. All words DRAFT.
import { useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import app from '../../app.json';
import phoneMind from '../../modules/phone-mind';
import { answers } from '../chat/running';
import { nameOf } from '../chat/turns';
import { PHONE_COMMANDS } from '../commands/run';
import { runs } from '../commands/running';
import { daemonOf, type Daemon } from '../daemons/catalog';
import { forgetTalk } from '../daemons/forget';
import { talkWith } from '../daemons/talk';
import type { Gateway, HomeCommand, Model } from '../net/gateway';
import { chats, clips } from '../store/db';
import { clearShared } from '../store/media';
import type { Change, Settings } from '../store/settings';
import { listOf } from '../tiiny/list';
import { choices, stateOf, suggested, type Job } from '../tiiny/models';
import { themed, useColour } from '../theme/use';
import { hush } from '../voice/running';
import { MindSettings } from './MindSettings';
import { confirm, Line, Page, Section, Small, SwitchLine, Title } from './parts';
import { Picture, ProfileSheet } from './Profile';
import { Sheet } from './Sheet';
import type { Home, Reach } from './useHome';
import { useRounds } from './useTalk';
import { VoiceSettings } from './VoiceSettings';

const CODE = 'https://github.com/CodeMusic/the-tiiny-daemons';
const SAYS: Record<Reach, string> = { looking: 'Looking', here: 'Connected', 'tiiny-away': 'Tiiny not reached', away: 'Home computer not reached' };
const HELPS: Record<Reach, string | null> = {
  looking: null,
  here: null,
  'tiiny-away': "Your gateway answered, but it can't reach your Tiiny. Check that the Tiiny is on, and on the same network as your home computer.",
  away: "Your home computer didn't answer. Check that it is on, that the gateway is running, and that this iPhone is online.",
};
const JOBS: [Job, string, string][] = [
  ['quick', 'Quick thinking', 'For chatting.'],
  ['large', 'Large thinking', 'For harder writing, such as new voices and songs.'],
  ['voice', 'Voice', 'For speaking.'],
  ['music', 'Music', 'For songs.'],
];

type Props = { gateway: Gateway, settings: Settings, home: Home, commands: HomeCommand[] | null, up: boolean, onChange: (change: Change) => void, onPairAgain: () => void };

export function SettingsTab({ gateway, settings, home, commands, up, onChange, onPairAgain }: Props) {
  const styles = useStyles();
  const colour = useColour();
  const [sheet, setSheet] = useState<'profile' | 'mind' | 'sound' | Job | null>(null);
  const models = useModelsOnce(gateway, up);
  const { away, profile } = settings;
  const daemon = daemonOf(settings.daemon);
  const job = JOBS.find(([j]) => j === sheet);

  const modelNote = (j: Job) => {
    const id = settings.models[j];
    if (!id) return 'Choose for me';
    return nameOf(models, id) + (models && !choices(j, models).some((m) => m.id === id) ? ', not on your Tiiny' : '');
  };

  return (
    <Page>
      <Title>Settings</Title>

      <Section title="The Tiiny" note={HELPS[home.reach]}>
        <Line first name="Address" note={settings.url} />
        <Line name="Your Tiiny" note={SAYS[home.reach]} good={home.reach === 'here'} />
        <Line name="This phone" note={settings.kind === 'owner' ? 'Owner' : 'Chat only'} />
        <Line link name="Test the connection" onPress={home.look} />
        <Line link name="Pair again" onPress={onPairAgain} />
      </Section>

      <Section title="Models">
        {JOBS.map(([j, name], i) => <Line key={j} first={!i} name={name} note={modelNote(j)} onPress={() => setSheet(j)} />)}
      </Section>

      <Section title="Default instructions" note="These go with every chat.">
        <TextInput
          style={styles.instructions} accessibilityLabel="Default instructions" value={settings.instructions} onChangeText={(instructions) => onChange({ instructions })}
          maxLength={4000} multiline placeholder="How it should answer. For example: keep answers short." placeholderTextColor={colour.faint}
        />
      </Section>

      <Section title="Profile">
        <Pressable accessibilityRole="button" accessibilityLabel="Profile" onPress={() => setSheet('profile')} style={({ pressed }) => [styles.person, pressed && styles.pressed]}>
          <Picture name={profile.picture} person={profile.name} size={44} />
          <Text style={[styles.name, styles.fill]}>{profile.name.trim() || 'Who you are'}</Text>
          <Text style={styles.more}>{'›'}</Text>
        </Pressable>
      </Section>

      {settings.daemons && (
        <Section title="Mind" note="How a daemon feels, what it is like, and how talking with you changes it.">
          <Line first name={daemon ? `${daemon.name}'s mind` : "Every daemon's mind"} onPress={() => setSheet('mind')} />
        </Section>
      )}

      {settings.daemons && daemon && (
        <Section title="Voice" note="How it sounds when it speaks.">
          <Line first name={`${daemon.name}'s voice`} onPress={() => setSheet('sound')} />
        </Section>
      )}

      {settings.daemons && daemon && <Talk daemon={daemon} />}

      <Away away={away} owner={settings.kind === 'owner'} home={home} onChange={onChange} />

      <Commands home={commands} off={settings.commandsOff} onChange={onChange} />

      <Section title="Experiments" note="Songs your daemon sings, videos your Tiiny makes, and skills that run on your home computer. They are new, can take up to an hour, and may not always work. Commands for them are made on your home computer's own page, and are listed above while this is on.">
        <SwitchLine first name="Experiments" note="On this iPhone only." on={settings.experiments} onChange={(experiments) => onChange({ experiments })} />
      </Section>

      <Section title="DAEMONS mode" note="Conversations in both modes are kept, whichever is on.">
        <SwitchLine first name="DAEMONS mode" note="A daemon from the game answers you." on={settings.daemons} onChange={(daemons) => onChange({ daemons })} />
      </Section>

      <Section title="About">
        <Line first name="Tiiny Daemons" note={`Version ${app.expo.version}`} />
        <Line link name="Its code, on GitHub" onPress={() => { Linking.openURL(CODE).catch(() => {}); }} />
      </Section>
      <Small>Unofficial: not made by, or connected with, Tiiny AI.</Small>

      <ProfileSheet up={sheet === 'profile'} profile={profile} onChange={onChange} onClose={() => setSheet(null)} />
      <VoiceSettings up={sheet === 'sound'} gateway={gateway} settings={settings} daemon={daemon} onClose={() => setSheet(null)} />
      <MindSettings up={sheet === 'mind'} daemon={daemon} cfg={settings.mind} onChange={onChange} onClose={() => setSheet(null)} />
      <Sheet title={job?.[1] ?? ''} up={!!job} onClose={() => setSheet(null)}>
        {job && (
          <ModelChoice
            job={job[0]} what={job[2]} models={models} chosen={settings.models[job[0]]}
            onChoose={(id) => {
              onChange((now) => ({ models: { ...now.models, [job[0]]: id } }));
              setSheet(null);
            }}
          />
        )}
      </Sheet>
    </Page>
  );
}

/** The Tiiny's models, as of opening this tab; null until they are known. */
function useModelsOnce(gateway: Gateway, up: boolean): Model[] | null {
  const list = listOf(gateway);
  const [models, setModels] = useState(list.now().models);
  useEffect(() => { if (up) list.fresh().then(setModels, () => setModels(list.now().models)); }, [list, up]);
  return models;
}

/** The conversation with the daemon being talked with, to delete. */
function Talk({ daemon }: { daemon: Daemon }) {
  const rounds = useRounds();
  const talk = useMemo(() => talkWith(chats, daemon), [daemon, rounds]);
  if (!talk) return null;
  const remove = async () => {
    const what = `Everything you and ${daemon.name} have said goes from this iPhone, with what it spoke aloud, its songs for you, and anything your commands sent there. Its personality and moods stay.`;
    if (!await confirm('Delete this conversation?', what, 'Delete', true)) return;
    try {
      forgetTalk(daemon, { chats, answers, runs, clips, hush });
      clearShared();
    } catch {
      Alert.alert('Not deleted', "This iPhone couldn't delete that. Try again in a while.");
    }
  };
  return (
    <Section title="Conversation">
      <Line first link bad name={`Delete your conversation with ${daemon.name}`} onPress={remove} />
    </Section>
  );
}

function Away({ away, owner, home, onChange }: { away: Settings['away'], owner: boolean, home: Home, onChange: Props['onChange'] }) {
  const [able, setAble] = useState(true);
  useEffect(() => { (phoneMind?.available() ?? Promise.resolve(false)).then(setAble, () => setAble(false)); }, []);

  const minds = (leavesHome: boolean) => home.status?.minds.filter((m) => m.leavesHome === leavesHome && (m.think || m.speak)).map((m) => m.name) ?? [];
  const who = (leavesHome: boolean) => (home.status ? `On your gateway: ${minds(leavesHome).join(', ') || 'none'}.` : '');
  const set = (part: Partial<Settings['away']>) => onChange((now) => ({ away: { ...now.away, ...part } }));

  // A question that may leave home may stay there too: the gateway knows no other way.
  const setWorld = async (on: boolean) => {
    if (!on) return set({ world: false });
    const names = minds(true).join(', ');
    const what = `When nothing at home can answer or speak, what you say, what is read aloud, your name and what you wrote about yourself will be sent over the internet to ${names || 'an AI outside your home'}.`;
    if (await confirm('Let your words leave home?', what, 'Turn on')) set({ world: true, home: true });
  };

  return (
    <Section title="If the Tiiny is away" note={`Who may answer or speak instead. An answer that isn't your Tiiny's says whose it is.${owner ? '' : ' This phone can only chat, so nothing you say is sent to a mind that leaves home.'}`}>
      <SwitchLine first name="Other minds at home" note={who(false)} on={away.home} onChange={(on) => set(on ? { home: true } : { home: false, world: false })} />
      {owner && <SwitchLine name="Minds that leave home" note={`Your words go out over the internet, to somebody else's computers. ${who(true)}`.trim()} on={away.world} onChange={setWorld} />}
      <SwitchLine name="This iPhone" note={able ? "Apple's AI and the iPhone's own voice, on the phone itself. Nothing is sent." : "The iPhone's own voice. Its own AI can't be used now."} on={away.phone} onChange={(phone) => set({ phone })} />
    </Section>
  );
}

function Commands({ home, off, onChange }: { home: HomeCommand[] | null, off: string[], onChange: Props['onChange'] }) {
  const all = [...(home ?? []), ...PHONE_COMMANDS];
  const set = (id: string, on: boolean) => onChange(({ commandsOff }) => ({ commandsOff: [...commandsOff.filter((o) => o !== id), ...(on ? [] : [id])] }));
  return (
    <Section
      title="Commands"
      note="When a message you send fits one of these, your home computer does something. They are made there, on its own page; here you can turn them off for this phone. In DAEMONS mode, your daemon is told what you asked and what came back, so that it can tell you in its own way; that stays at home or on this iPhone. Otherwise, the AI you chat with isn't told of either."
    >
      {all.map((c, i) => (
        <SwitchLine key={c.id} first={!i} name={c.name} note={c.confirm ? 'Asks first' : 'Runs without asking'} on={!off.includes(c.id)} onChange={(on) => set(c.id, on)} />
      ))}
      {!home && <Line first={!all.length} name="Your home computer hasn't been asked yet" />}
      {home && !all.length && <Line first name="No commands yet" />}
    </Section>
  );
}

type ChoiceProps = { job: Job, what: string, models: Model[] | null, chosen: string, onChoose: (id: string) => void };

function ModelChoice({ job, what, models, chosen, onChoose }: ChoiceProps) {
  const styles = useStyles();
  const able = choices(job, models ?? []);
  const usual = suggested(job, models ?? []);
  const rows = [
    { id: '', name: 'Choose for me', note: usual ? `Now: ${nameOf(models, usual.id)}` : '' },
    ...able.map((m) => ({ id: m.id, name: nameOf(models, m.id), note: stateOf(m) === 'loaded' ? 'Loaded' : 'Not loaded' })),
  ];
  if (chosen && !able.some((m) => m.id === chosen)) rows.push({ id: chosen, name: nameOf(models, chosen), note: models ? 'Not on your Tiiny' : '' });
  return (
    <ScrollView contentContainerStyle={styles.list} contentInsetAdjustmentBehavior="automatic">
      <Small>{what}</Small>
      <View style={styles.card}>
        {rows.map((r, i) => (
          <Pressable
            key={r.id} accessibilityRole="button" accessibilityState={{ selected: r.id === chosen }} onPress={() => onChoose(r.id)}
            style={({ pressed }) => [styles.person, i > 0 && styles.line, pressed && styles.pressed]}
          >
            <View style={styles.fill}>
              <Text style={styles.name}>{r.name}</Text>
              {!!r.note && <Small>{r.note}</Small>}
            </View>
            {r.id === chosen && <Text style={styles.tick}>{'✓'}</Text>}
          </Pressable>
        ))}
      </View>
      {!models && <Small>Your Tiiny couldn't be asked which models it has.</Small>}
      {models && !able.length && <Small>Your Tiiny has no model for this yet.</Small>}
    </ScrollView>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  instructions: { minHeight: 100, maxHeight: 260, padding: 14, paddingTop: 12, fontSize: 17, lineHeight: 22, color: colour.text },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 14, paddingVertical: 10 },
  pressed: { opacity: 0.5 },
  fill: { flex: 1 },
  name: { fontSize: 17, color: colour.text },
  more: { fontSize: 20, color: colour.faint },
  tick: { fontSize: 17, color: colour.tint },
  list: { padding: 20, paddingTop: 8, gap: 12 },
  card: { backgroundColor: colour.card, borderRadius: 12, overflow: 'hidden' },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colour.line },
}));
