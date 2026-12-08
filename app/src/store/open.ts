// Opening what is kept on this phone. What can't be opened is left alone, and said (screens/CantOpen.tsx).
import { NewerDatabase } from './chats';

export type Trouble = 'newer' | 'unopened';

// DRAFT, all of them.
export const TROUBLE: Record<Trouble, { title: string, what: string }> = {
  newer: {
    title: 'Update this app',
    what: "A newer version of Tiiny Daemons has been used on this iPhone, and this one can't read what it kept. Update the app, and everything will be there. Nothing has been deleted.",
  },
  unopened: {
    title: "Your conversations can't be opened",
    what: "This iPhone couldn't open what the app keeps on it. Check that it has room left, then close the app and open it again. Nothing has been deleted; deleting the app would delete it all.",
  },
};

export function opened<T>(open: () => T): { store: T } | { trouble: Trouble } {
  try {
    return { store: open() };
  } catch (e) {
    return { trouble: e instanceof NewerDatabase ? 'newer' : 'unopened' };
  }
}
