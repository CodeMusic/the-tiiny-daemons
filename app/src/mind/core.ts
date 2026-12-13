// T-831: ONE MIND's core, copied from the companion by tools/copy_daemons.py (app/vendor/companion/src/psyche/mind/,
// never edited here). This is the one door to it: the rest of the app imports from this file, never from the vendor folder.
export * from '../../vendor/companion/src/psyche/mind/index.js';
// T-831: each type's side (REASON or INSTINCT), which weighs a daemon's two ways of feeling (MEMORY-LIT FEELINGS)
export { TYPE_SIDE } from '../../vendor/companion/src/psyche/lean.js';
