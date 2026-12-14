// T-831 (the dreams plan, Task 9): on the first opening after 6 a.m., each daemon talked with the day before has dreamt (dream/dreams.ts).
// Asked one at a time, in the same queue as scoring, so that a person's words always come first; no further than home.
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import phoneMind from '../../modules/phone-mind';
import { canSwitchThinking, chooseModel } from '../chat/turns';
import { daemonOf } from '../daemons/catalog';
import { dreamNight, lastWake, writeWith } from '../dream/dreams';
import { askMinds } from '../minds/chain';
import { mindConfig, scoring } from '../mind/running';
import type { Gateway } from '../net/gateway';
import { dreams, minds } from '../store/db';
import type { Settings } from '../store/settings';
import { listOf } from '../tiiny/list';

export function useDreaming(gateway: Gateway, settings: Settings): void {
  const latest = useRef(settings);
  useEffect(() => { latest.current = settings; });
  useEffect(() => {
    const look = () => {
      const now = Date.now();
      const wake = lastWake(now);
      for (const due of dreams.due(wake)) {
        const daemon = daemonOf(due.daemon);
        if (!daemon) continue;
        void scoring.add(async () => {
          const s = latest.current;
          const models = await listOf(gateway).fresh().catch(() => null);
          const { id } = chooseModel(models, '', s.models.quick);
          const model = { model: id, thinking: canSwitchThinking(models?.find((m) => m.id === id)) ? false : undefined };
          const write = writeWith(askMinds(gateway, { ...s.away, world: false }, phoneMind), model);
          await dreamNight({ daemon, due, wake, now: Date.now(), minds, dreams, cfg: mindConfig(), person: s.profile.name, write });
        });
      }
    };
    look();
    const back = AppState.addEventListener('change', (state) => { if (state === 'active') look(); });
    return () => back.remove();
  }, [gateway]);
}
