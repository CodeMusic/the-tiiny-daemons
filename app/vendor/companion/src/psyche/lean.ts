// STAND-IN, written by tools/copy_daemons.py from daemons-companion's server/src/psyche/lean.ts -- only the lines the copied files use,
// so the rest of that file's imports stay in the companion. Never edit it; run the tool.
export type Side = "REASON" | "INSTINCT";
export type View = "HARMONIA" | "TECHNE" | "SOPHROSYNE";
export const TYPE_SIDE: Readonly<Record<string, Side>> = {
  CONTENT: "REASON", LOGIC: "REASON", VECTOR: "REASON", STRATUM: "REASON", LEGACY: "REASON",
  FROZEN: "REASON", HARDENED: "REASON", CORRUPT: "REASON", GROWTH: "REASON",
  CONTEXT: "INSTINCT", SIGNAL: "INSTINCT", LATENT: "INSTINCT", SWARM: "INSTINCT", ENTROPY: "INSTINCT",
  FLOW: "INSTINCT", EMERGENT: "INSTINCT", OPAQUE: "INSTINCT", ORACLE: "INSTINCT",
};
