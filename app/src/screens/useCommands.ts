import { useEffect, useState } from 'react';

import type { Gateway, HomeCommand, Status } from '../net/gateway';

/** The home computer's commands, as last known; null until once known. Asked for whenever home is found to be there (useHome). */
export function useCommands(gateway: Gateway, found: Status | null, experiments: boolean): HomeCommand[] | null {
  const [commands, setCommands] = useState<HomeCommand[] | null>(null);
  useEffect(() => {
    if (!found) return;
    let over = false;
    gateway.commands(experiments).then((c) => { if (!over) setCommands(c); }, () => {});
    return () => { over = true; };
  }, [gateway, found, experiments]);
  return commands;
}
