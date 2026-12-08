import { createContext, type ReactNode } from 'react';

/** Who is talking, beside what each says: in a chat with a daemon. Null in the regular one. `size` is how wide each picture is. */
export type Faces = { mine: ReactNode, theirs: ReactNode, size: number };

export const FacesHere = createContext<Faces | null>(null);
