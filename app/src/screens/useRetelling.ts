import { useEffect, useRef } from 'react';

import phoneMind from '../../modules/phone-mind';
import { canSwitchThinking, chooseModel } from '../chat/turns';
import { runs } from '../commands/running';
import { retellRun } from '../daemons/retell';
import type { Gateway } from '../net/gateway';
import { chats, minds } from '../store/db';
import type { Settings } from '../store/settings';
import { listOf } from '../tiiny/list';

/** In DAEMONS mode, whatever a command does is told of by the daemon it was asked in front of (daemons/retell.ts). */
export function useRetelling(gateway: Gateway, settings: Settings): void {
  const latest = useRef(settings);
  useEffect(() => { latest.current = settings; });
  useEffect(() => runs.onDone((message) => {
    const now = latest.current;
    const model = async (own: string) => {
      const models = await listOf(gateway).fresh().catch(() => null);
      const { id } = chooseModel(models, own, now.models.quick);
      return { model: id, thinking: canSwitchThinking(models?.find((m) => m.id === id)) ? false : undefined };
    };
    void retellRun(message, { chats, minds, gateway, settings: now, phone: phoneMind, runs, model });
  }), [gateway]);
}
