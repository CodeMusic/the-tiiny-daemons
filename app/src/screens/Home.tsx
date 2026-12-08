// A placeholder for the SETTINGS tab: whether home can be reached, and pairing again. All words DRAFT.
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import type { Gateway } from '../net/gateway';
import { Button, Page, Rows, Small, Title } from './parts';

type Reach = 'looking' | 'here' | 'tiiny-away' | 'away';
const SAYS: Record<Reach, string> = { looking: 'Looking', here: 'Connected', 'tiiny-away': 'Tiiny not reached', away: 'Gateway not reached' };

export function Home({ gateway, daemons, onPairAgain }: { gateway: Gateway, daemons: boolean, onPairAgain: () => void }) {
  const [reach, setReach] = useState<Reach>('looking');

  useEffect(() => {
    let here = true;
    const look = () => gateway.status().then(
      (s) => { if (here) setReach(s.tiiny ? 'here' : 'tiiny-away'); },
      () => { if (here) setReach('away'); }, // a key no longer known is heard by the app, which goes back to pairing
    );
    look();
    const back = AppState.addEventListener('change', (state) => { if (state === 'active') look(); });
    return () => {
      here = false;
      back.remove();
    };
  }, [gateway]);

  return (
    <Page>
      <Title>Tiiny Daemons</Title>
      <Rows rows={[
        { name: 'Your Tiiny', note: SAYS[reach], good: reach === 'here' },
        { name: 'DAEMONS mode', note: daemons ? 'On' : 'Off' },
      ]} />
      <Button plain label="Pair again" onPress={onPairAgain} />
      <Small>Unofficial: not made by, or connected with, Tiiny AI.</Small>
    </Page>
  );
}
