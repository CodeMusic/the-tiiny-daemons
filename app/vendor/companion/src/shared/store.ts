// STAND-IN, written by tools/copy_daemons.py for daemons-companion's server/src/shared/store.ts -- the shape of the few methods the copied
// files call, checked against the source; nothing here calls them. Never edit it; run the tool.
export type Store = {
  getSetting(key: string): string | null;
  setSetting(key: string, value: string | null): void;
  interactionsSince(since: Date, daemon?: number | null): { at: string; kind: string; detail: string | null }[];
  logInteraction(kind: string, detail: string | null, at?: Date, daemon?: number | null): void;
};
