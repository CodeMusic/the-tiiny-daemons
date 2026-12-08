import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import type { Gateway, Status } from '../net/gateway';

export type Reach = 'looking' | 'here' | 'tiiny-away' | 'away';
/** Whether home can be reached, and what it last said of itself. */
export type Home = { reach: Reach, status: Status | null, look: () => void };

/** Looked for at the start, on coming back to the app, when asked, and whenever `again` changes. */
export function useHome(gateway: Gateway, again: string): Home {
  const [found, setFound] = useState<Omit<Home, 'look'>>({ reach: 'looking', status: null });
  const turn = useRef(0);
  const look = useCallback(() => {
    const mine = ++turn.current;
    const say = (f: Omit<Home, 'look'>) => { if (mine === turn.current) setFound(f); };
    gateway.status().then(
      (status) => say({ reach: status.tiiny ? 'here' : 'tiiny-away', status }),
      () => say({ reach: 'away', status: null }), // a key no longer known is heard by the app, which goes back to pairing
    );
  }, [gateway]);
  useEffect(() => {
    look();
    const back = AppState.addEventListener('change', (state) => { if (state === 'active') look(); });
    return () => back.remove();
  }, [look, again]);
  return { ...found, look: () => { setFound((f) => ({ ...f, reach: 'looking' })); look(); } };
}
