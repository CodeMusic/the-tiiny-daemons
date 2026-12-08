// Settings > Voice: how the daemon being talked with sounds. All words DRAFT.
import { useState, useSyncExternalStore } from 'react';
import { Alert, ScrollView, StyleSheet, TextInput } from 'react-native';

import phoneMind from '../../modules/phone-mind';
import { canSwitchThinking, thinkers } from '../chat/turns';
import type { Daemon } from '../daemons/catalog';
import { askMinds } from '../minds/chain';
import type { Gateway } from '../net/gateway';
import { voices } from '../store/db';
import type { Settings } from '../store/settings';
import { listOf } from '../tiiny/list';
import { suggested } from '../tiiny/models';
import { themed } from '../theme/use';
import { newVoice, RECIPE_MOST } from '../voice/recipe';
import { Button, confirm, Line, Section } from './parts';
import { Sheet } from './Sheet';

type Props = { up: boolean, gateway: Gateway, settings: Settings, daemon: Daemon | null, onClose: () => void };

export function VoiceSettings({ up, gateway, settings, daemon, onClose }: Props) {
  return (
    <Sheet title="Voice" up={up} onClose={onClose}>
      <ScrollView contentContainerStyle={fixed.list} contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled">
        {daemon && <One key={daemon.id} gateway={gateway} settings={settings} daemon={daemon} />}
      </ScrollView>
    </Sheet>
  );
}

const making = new Set<number>(); // daemons a voice is being made for, though this be closed meanwhile

function One({ gateway, settings, daemon }: Pick<Props, 'gateway' | 'settings'> & { daemon: Daemon }) {
  const styles = useStyles();
  const own = useSyncExternalStore(voices.subscribe, () => voices.own(daemon));
  const [busy, setBusy] = useState(making.has(daemon.id));
  const [typed, setTyped] = useState<string | null>(null); // while it is being written, it is as it was typed

  const [anew, setAnew] = useState(0); // a box that new words are put in doesn't grow to fit them: a new one does

  const orSay = (work: () => void) => {
    try {
      work();
    } catch {
      Alert.alert('Not kept', "This iPhone couldn't keep that. Check that it has room left.");
    }
  };

  const make = async () => {
    if (making.has(daemon.id)) return;
    if (own !== null && !await confirm('Make a new voice?', 'It takes the place of the one written here.', 'Make a new voice')) return;
    making.add(daemon.id);
    setBusy(true);
    try {
      const models = await listOf(gateway).fresh().catch(() => null);
      const able = thinkers(models ?? []);
      const large = able.find((m) => m.id === settings.models.large) ?? suggested('large', models ?? []);
      const thinking = canSwitchThinking(large) ? false : undefined;
      const made = await newVoice(daemon, { ask: askMinds(gateway, settings.away, phoneMind), model: large?.id ?? '', thinking, voices });
      setTyped(null);
      setAnew((n) => n + 1);
      if (!made) Alert.alert('No new voice', `No new voice came for ${daemon.name}. Try again in a while.`);
    } catch {
      Alert.alert('Not kept', "This iPhone couldn't keep that. Check that it has room left.");
    } finally {
      making.delete(daemon.id);
      setBusy(false);
    }
  };

  const original = async () => {
    if (await confirm('Use the original voice?', `What is written here goes, and ${daemon.name} sounds as it first did.`, 'Use the original')) {
      orSay(() => voices.forget(daemon));
      setTyped(null);
      setAnew((n) => n + 1);
    }
  };

  return (
    <>
      <Section title={`How ${daemon.name} sounds`} note="Your Tiiny makes the voice from these words, so change them as you like. With none, it has its original voice.">
        <TextInput
          key={anew} style={styles.words} accessibilityLabel={`How ${daemon.name} sounds`} value={typed ?? voices.recipe(daemon)} editable={!busy} multiline scrollEnabled={false} maxLength={RECIPE_MOST}
          onFocus={() => setTyped(voices.recipe(daemon))} onBlur={() => setTyped(null)}
          onChangeText={(words) => {
            setTyped(words);
            orSay(() => voices.save(daemon, words));
          }}
        />
        {own !== null && !busy && <Line link name="Use the original" onPress={original} />}
      </Section>
      <Button label={busy ? 'Making a new voice' : 'Make a new voice'} busy={busy} onPress={make} />
    </>
  );
}

const fixed = StyleSheet.create({ list: { padding: 20, paddingTop: 8, gap: 24 } });
const useStyles = themed((colour) => StyleSheet.create({
  words: { minHeight: 120, padding: 14, paddingTop: 12, fontSize: 17, lineHeight: 23, color: colour.text },
}));
