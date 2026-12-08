import { Button, Page, Small, Title, Words } from './parts';

/** Asked once, after the first pairing. All words DRAFT. */
export function AskDaemons({ onAnswer }: { onAnswer: (daemons: boolean) => void }) {
  return (
    <Page>
      <Title>Do you play DAEMONS?</Title>
      <Words>In DAEMONS mode you choose a daemon from the game, and it answers you.</Words>
      <Button label="Yes, turn on DAEMONS mode" onPress={() => onAnswer(true)} />
      <Button plain label="No" onPress={() => onAnswer(false)} />
      <Small>You can change this at any time in Settings.</Small>
    </Page>
  );
}
