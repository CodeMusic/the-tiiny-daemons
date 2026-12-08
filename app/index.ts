import { registerRootComponent } from 'expo';

import { CantOpen } from './src/screens/CantOpen';
import { trouble } from './src/store/db';

// The rest is looked at only if what is kept was opened: much of it uses that at once.
registerRootComponent(trouble ? CantOpen : require('./App').default);
