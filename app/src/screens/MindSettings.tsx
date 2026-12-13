// Settings > Mind: the mind of the daemon being talked with, and how every daemon's works. All words DRAFT.
import { useMemo, useSyncExternalStore } from 'react';
import { Alert, ScrollView, StyleSheet } from 'react-native';

import { daemonOf, type Daemon } from '../daemons/catalog';
import { AXES, TRAITS, type Change } from '../mind/core';
import type { Axis, Nature, TiinyConfig, Trait } from '../mind/types';
import { feeling } from '../mind/words';
import { minds } from '../store/db';
import type { Change as SettingsChange } from '../store/settings';
import { confirm, Line, Section, SwitchLine } from './parts';
import { Sheet } from './Sheet';
import { Slider } from './Slider';

const TRAIT: Record<Trait, [string, string, string]> = {
  O: ['Openness', 'keeps to what it knows', 'curious'],
  C: ['Conscientiousness', 'impulsive', 'careful'],
  E: ['Extraversion', 'quiet, inward', 'outgoing'],
  A: ['Agreeableness', 'blunt', 'warm, trusting'],
  N: ['Neuroticism', 'steady', 'easily upset'],
};
const MOOD: Record<Axis, [string, string, string]> = {
  glad: ['Glad', 'joyless', 'delighted'],
  mad: ['Mad', 'at peace with you', 'furious'],
  sad: ['Sad', 'light-hearted', 'heartbroken'],
  afraid: ['Afraid', 'calm, brave', 'terrified'],
  companionship: ['Companionship', 'lonely', 'close to you'],
  belonging: ['Belonging', 'uncared for', 'at home'],
  engagement: ['Engagement', 'bored', 'absorbed'],
  excitement: ['Excitement', 'flat', 'thrilled'],
};

const count = (one: string, more = `${one}s`) => (n: number) => `${n} ${n === 1 ? one : more}`;

type Props = { up: boolean, daemon: Daemon | null, cfg: TiinyConfig, onChange: (change: SettingsChange) => void, onClose: () => void };

export function MindSettings({ up, daemon, cfg, onChange, onClose }: Props) {
  return (
    <Sheet title="Mind" up={up} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.list} contentInsetAdjustmentBehavior="automatic">
        {daemon && <One key={daemon.id} daemon={daemon} cfg={cfg} />}
        <Every cfg={cfg} onChange={onChange} />
      </ScrollView>
    </Sheet>
  );
}

function One({ daemon, cfg }: { daemon: Daemon, cfg: TiinyConfig }) {
  const rounds = useSyncExternalStore(minds.subscribe, minds.rounds);
  const { state, nature, words } = useMemo(() => {
    const state = minds.read(daemon, cfg); // T-831: the core's reading of it
    return { state, nature: minds.nature(daemon), words: feeling(state).words };
  }, [daemon, cfg, rounds]);
  // Only what was slid is changed, in the mind as it is by then.
  const set = (change: Change) => orSay(() => minds.set(daemon, cfg, change));
  const setNature = (p: Partial<Nature>) => orSay(() => minds.setNature(daemon, cfg, p));
  const calm = async () => {
    if (await confirm(`Put ${daemon.name} back to its nature?`, 'Its mood goes back to its mood at rest, its personality to its nature, and it lets go of any thought it is stuck on.', 'Back to its nature')) orSay(() => minds.calm(daemon, cfg));
  };
  const forget = async () => {
    if (await confirm(`Put ${daemon.name} back as the game has it?`, 'Everything you set by hand here goes, and so does all it feels and has become.', 'As the game has it', true)) orSay(() => minds.forget(daemon));
  };
  return (
    <>
      <Section title={`How ${daemon.name} feels now`} note="This goes back to its nature by itself, in time.">
        <Line first name={words[0].toUpperCase() + words.slice(1)} />
        {state.thought && <Line name={`It keeps thinking of this: ${state.thought.why}`} />}
        {AXES.map((a) => <Slider key={a} name={MOOD[a][0]} ends={[MOOD[a][1], MOOD[a][2]]} from={-10} to={10} value={state.mood[a]} onChange={(v) => set({ m: { [a]: v } })} />)}
      </Section>
      <Section title="Its personality now">
        {TRAITS.map((t, i) => <Slider key={t} first={!i} name={TRAIT[t][0]} ends={[TRAIT[t][1], TRAIT[t][2]]} from={-10} to={10} value={state.nature[t]} onChange={(v) => set({ p: { [t]: v } })} />)}
      </Section>
      <Section title="Its nature" note="How far its personality can change from. Its mood at rest comes from it.">
        {TRAITS.map((t, i) => <Slider key={t} first={!i} name={TRAIT[t][0]} ends={[TRAIT[t][1], TRAIT[t][2]]} from={-10} to={10} value={nature[t]} onChange={(v) => setNature({ [t]: v })} />)}
      </Section>
      {/* T-831 (the user, 2026-12-13): its mood at rest is worked out from its nature, so it is shown, not set. DRAFT */}
      <Section title="Its mood at rest, from its nature">
        {AXES.map((a, i) => <Line key={a} first={!i} name={MOOD[a][0]} note={String(state.base[a])} />)}
      </Section>
      <Section title="Put back">
        <Line first link name="Back to its nature" onPress={calm} />
        <Line link name="Back as the game has it" onPress={forget} />
      </Section>
    </>
  );
}

function Every({ cfg, onChange }: Pick<Props, 'cfg' | 'onChange'>) {
  const set = (part: Partial<TiinyConfig>) => onChange((now) => ({ mind: { ...now.mind, ...part } }));
  const calm = async () => {
    if (await confirm('Put every daemon back to its nature?', 'The mood of every daemon goes back to its mood at rest, and its personality to its nature.', 'Back to their natures')) orSay(() => minds.calmAll(daemonOf, cfg));
  };
  return (
    <Section title="Every daemon">
      <Slider first name="How strongly talk moves it" from={0} to={5} step={0.5} value={cfg.strength} say={(n) => (n ? `× ${n}` : 'not at all')} onChange={(strength) => set({ strength })} />
      <Slider name="A mood fades in" from={1} to={24} value={cfg.returnHours} say={count('hour')} onChange={(returnHours) => set({ returnHours })} />
      <SwitchLine name="Thoughts that stick" note="A strong mood with a cause can stay with it, until you talk it through." on={cfg.ruminate} onChange={(ruminate) => set({ ruminate })} />
      {cfg.ruminate && <Slider name="A thought lasts, at most" from={1} to={10} value={cfg.maxRounds} say={(n) => `${count('round')(n)}, ${count('hour')(n * cfg.returnHours)}`} onChange={(maxRounds) => set({ maxRounds })} />}
      <SwitchLine name="Personality can change" note="A long time at an extreme of a mood changes what it is like, a point at a time." on={cfg.drift} onChange={(drift) => set({ drift })} />
      {cfg.drift && (
        <>
          <Slider name="An extreme is" from={5} to={10} value={cfg.driftAt} say={(n) => (n < 10 ? `${n} or beyond` : '10')} onChange={(driftAt) => set({ driftAt })} />
          <Slider name="A point takes" from={1} to={24} value={cfg.driftHours} say={(n) => `${count('hour')(n)} of it`} onChange={(driftHours) => set({ driftHours })} />
          <Slider name="Within" from={1} to={14} value={cfg.driftDays} say={count('day')} onChange={(driftDays) => set({ driftDays })} />
          <Slider name="At most a point every" from={1} to={14} value={cfg.driftEvery} say={(n) => (n === 1 ? 'day' : `${n} days`)} onChange={(driftEvery) => set({ driftEvery })} />
          <Slider name="Never further from its nature than" from={0} to={20} value={cfg.driftMost} say={count('point')} onChange={(driftMost) => set({ driftMost })} />
        </>
      )}
      <Line link name="Every daemon back to its nature" onPress={calm} />
    </Section>
  );
}

function orSay(work: () => void): void {
  try {
    work();
  } catch {
    Alert.alert('Not kept', "This iPhone couldn't keep that. Check that it has room left.");
  }
}

const styles = StyleSheet.create({ list: { padding: 20, paddingTop: 8, gap: 24 } });
