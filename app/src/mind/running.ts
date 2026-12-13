import { AppState } from 'react-native';

import { answers } from '../chat/running';
import { daemonOf } from '../daemons/catalog';
import { keep, minds } from '../store/db';
import { loadSettings } from '../store/settings';
import { Scoring } from './scoring';
import type { TiinyConfig } from './types';

/** The app's one queue of exchanges to score. */
export const scoring = new Scoring(answers);

/** How minds work, as Settings has it at this moment. */
export const mindConfig = (): TiinyConfig => loadSettings(keep).mind;

// On coming back to the app: what the daemon being talked with has come to feel meanwhile.
AppState.addEventListener('change', (state) => {
  if (state !== 'active') return;
  const { daemon, mind } = loadSettings(keep);
  const who = daemonOf(daemon);
  if (who) minds.load(who, mind);
  minds.wake();
});
