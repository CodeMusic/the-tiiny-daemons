// Who the person is. All words DRAFT.
import { useState } from 'react';
import { Alert, Image, StyleSheet, Text, View } from 'react-native';

import { choosePicture, deletePicture, pictureUri } from '../store/picture';
import type { Change, Settings } from '../store/settings';
import { themed, useColour } from '../theme/use';
import { Action } from './Bubble';
import { Field, Page, Small } from './parts';
import { Sheet } from './Sheet';

type Props = { up: boolean, profile: Settings['profile'], onChange: (change: Change) => void, onClose: () => void };

export function ProfileSheet({ up, profile, onChange, onClose }: Props) {
  const styles = useStyles();
  const [choosing, setChoosing] = useState(false);
  const set = (part: Partial<Settings['profile']>) => onChange((now) => ({ profile: { ...now.profile, ...part } }));
  const setPicture = (picture: string) => {
    set({ picture });
    deletePicture(profile.picture); // only once the new one is kept
  };
  const choose = async () => {
    if (choosing) return;
    setChoosing(true);
    try {
      const picture = await choosePicture();
      if (picture) setPicture(picture);
    } catch {
      Alert.alert('Not chosen', "That picture couldn't be used. Choose another.");
    } finally {
      setChoosing(false);
    }
  };
  return (
    <Sheet title="Profile" up={up} onClose={onClose}>
      <Page>
        <View style={styles.top}>
          <Picture name={profile.picture} person={profile.name} size={96} />
          <View style={styles.beside}>
            <Action label={profile.picture ? 'Change picture' : 'Choose a picture'} off={choosing} onPress={choose} />
            {!!profile.picture && <Action bad label="Remove picture" off={choosing} onPress={() => setPicture('')} />}
          </View>
        </View>
        <Field label="Name" value={profile.name} onChangeText={(name) => set({ name })} maxLength={80} autoCapitalize="words" textContentType="none" />
        <Field
          label="About you" value={profile.about} onChangeText={(about) => set({ about })} maxLength={2000} multiline autoCorrect spellCheck
          placeholder="Anything that helps it talk with you"
        />
        <Small>Your name and what you write here go with every chat, to whichever AI answers it. Your picture stays on this iPhone.</Small>
      </Page>
    </Sheet>
  );
}

/** The person's picture, or the first letter of their name. `quiet`: VoiceOver passes it by, as beside every line it is no news. */
export function Picture({ name, person, size, quiet }: { name: string, person: string, size: number, quiet?: boolean }) {
  const styles = useStyles();
  const colour = useColour();
  const [broken, setBroken] = useState('');
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (name && name !== broken) return <Image accessible={!quiet} accessibilityLabel={quiet ? undefined : 'Your picture'} source={{ uri: pictureUri(name) }} style={round} onError={() => setBroken(name)} />;
  return (
    <View style={[styles.none, round]} accessibilityElementsHidden>
      <Text style={{ fontSize: size / 2.4, color: colour.soft }} allowFontScaling={false}>{Array.from(person.trim())[0]?.toUpperCase() ?? '?'}</Text>
    </View>
  );
}

const useStyles = themed((colour) => StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 20 },
  beside: { flex: 1, alignItems: 'flex-start' },
  none: { backgroundColor: colour.fill, alignItems: 'center', justifyContent: 'center' },
}));
