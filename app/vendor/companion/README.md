# Vendored from daemons-companion

Everything in this folder except this file is written by `tools/copy_daemons.py` and **never edited by hand**: the tool
regenerates it, and `python3 tools/copy_daemons.py --check` exits 1 when anything here differs from the companion.
The layout mirrors the companion's `server/` (the files import each other as `../../data/x.json` and `./y.js`), so the
copies run unchanged. They carry no note of their own, because a note would count as an edit; this file says where they are from.

**Copied byte for byte** (from `daemons-companion/server/`):

- `src/psyche/personaof.ts`, `src/psyche/voices.ts`, `src/psyche/gender.ts`, `src/psyche/sing.ts`
- `src/machine/say.ts` (`sayable()`, the way DAEMONS is said DAY-mons)
- `src/damagotchi/ownsong.ts`, `src/damagotchi/singabout.ts` (new words set to a part), `src/shared/songmix.ts`, `src/psyche/songstyle.ts` (how a nature and mood perform a song, which songmix.ts reads), `src/game/save/growth.ts`
- `src/damagotchi/bubbles.ts` (what the daemon says in a bubble, and when), `src/psyche/holidays.ts`, `src/psyche/seasons.ts`
- `data/week.json`, `data/holidays.json`, `data/seasons.json`
- `src/psyche/mind/types.ts`, `src/psyche/mind/curve.ts`, `src/psyche/mind/nature.ts`, `src/psyche/mind/pushes.ts`, `src/psyche/mind/push.ts`,
  `src/psyche/mind/settle.ts`, `src/psyche/mind/restless.ts`, `src/psyche/mind/read.ts`, `src/psyche/mind/hand.ts`, `src/psyche/mind/pack.ts`,
  `src/psyche/mind/words.ts` with `data/nature_words.json` and `data/mood_words.json` (a nature and its moods in words, the same on every platform), `src/psyche/mind/index.ts`: ONE MIND's core (T-831), the rules every daemon feels by; `app/src/mind/` is only its adapter
- `src/psyche/mind/lit/types.ts`, `src/psyche/mind/lit/shape.ts`, `src/psyche/mind/lit/memory.ts`, `src/psyche/mind/lit/inorder.ts`,
  `src/psyche/mind/lit/atonce.ts`, `src/psyche/mind/lit/callosum.ts`, `src/psyche/mind/lit/index.ts`: MEMORY-LIT FEELINGS (T-831),
  a memory kept beside each mind and read two ways; and `test/mind/lit-cases.json`, the shared cases `app/src/mind/lit.test.ts` runs on these copies
- `src/damagotchi/dreams.ts`, `src/psyche/dreamprint.ts`: how a daemon dreams and the signature a dream leaves (T-831, the dreams plan);
  `app/src/dream/` is only their adapter

**Stand-ins**, cut by the tool from named lines of files whose other imports reach the companion's server (each says so in its first line):

- `src/psyche/feelings.ts`: the `Feelings` types that `voices.ts` names
- `src/game/save/reader.ts`: the one function, `shinyOf`, that `ownsong.ts` re-exports
- `src/psyche/lean.ts`: each type's side, `TYPE_SIDE`, that MEMORY-LIT FEELINGS' weights read (T-831), and the `Side` and `View` types `dreams.ts` names
- `src/psyche/dreamsigns.ts`, `src/psyche/signs.ts`: the `DreamSigns` types `dreams.ts` names

**Written stand-ins**, for a source that is a class: only the shape of the methods the copies call, each checked by the tool to be in the source still:

- `src/shared/store.ts`: `Store`, which `dreams.ts`'s journal functions take; the Tiiny calls none of them

**Trimmed data**, made by the tool from the companion's, to the 399 daemons that have words of their own and the fields the app reads:

- `data/species.json`
- `data/songs.json`

Metro resolves the copies' `./x.js` imports to `x.ts` through `app/metro.config.js`. Nothing here is Nintendo's; the sprites are in `app/data/sprites/`, and the harp that plays the songs,
made for the project, is in `app/data/harp.ts`.
