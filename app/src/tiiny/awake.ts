import { AppState } from 'react-native';

import { setAwake } from './list';

// Not `inactive`, which is only a call or the control centre passing over the app.
AppState.addEventListener('change', (state) => {
  if (state === 'active') setAwake(true);
  if (state === 'background') setAwake(false);
});
