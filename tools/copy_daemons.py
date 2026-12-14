#!/usr/bin/env python3
"""copy_daemons.py -- bring the daemons in from daemons-companion, and check that the copies are current (C-794, Task 10).

    python3 tools/copy_daemons.py --check     # the default: say what is stale, change nothing
    python3 tools/copy_daemons.py --write     # make the copies current

Run on the author's machine, where the companion is checked out: --source PATH, else $DAEMONS_COMPANION, else
~/Projects/daemons-companion. The app and its tests never need it; they read what this wrote.

Exit codes:  0 the copies are current (or were just written)
             1 stale: something differs from the source (--check names it)
             2 the source checkout is not here: nothing was checked, so it is neither a pass nor a failure
             3 refused: the source is not what the tool expects (not 399 daemons, a missing sprite or song), a number
               would come to mean another daemon (people's conversations are kept by it; see --renamed), or a
               secrets pattern matched what would be written (file and row are named, never the text)

Imports beyond the standard library: Pillow (to read the 64x64 sprites). Python 3.9+. No network.

What it writes (nothing is ever edited by hand; --check regenerates all of it and compares):
  app/data/daemons.json         one row each: id, name, types, category, entry, said, sprite, palette{light,dark}, base{p} (T-831: its mood at rest is the core's to work out)
  app/data/sprites/<id>.png     the sprites, byte for byte; app/data/sprites.ts names them (React Native needs static requires)
  app/data/harp.ts              the harp that plays their songs, one note of it
  app/vendor/companion/         the companion's own files, copied byte for byte (COPIES); two STAND-INS cut from named
                                lines of files whose other imports stay home (STANDINS); and two data files trimmed to the
                                399 and to the fields the app reads (GENERATED). Its README says which is which.

A daemon is a PLACEHOLDER, and left out, when species.json gives it no `said` (no words of its own): that is a rule about the
data, not a list of names. The tool refuses unless it finds exactly --expect (399) daemons that are not.
"""
from __future__ import annotations

import argparse
import base64
import json
import math
import os
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

# ---- what is copied -------------------------------------------------------------------------------------------------
# paths are relative to daemons-companion/server/ and mirrored under app/vendor/companion/ (the files import each other
# as ../../data/x.json and ./y.js, so the shape has to stay)
COPIES = (
    "src/psyche/personaof.ts", "src/psyche/voices.ts", "src/psyche/gender.ts", "src/psyche/sing.ts",
    "src/machine/say.ts", "src/damagotchi/ownsong.ts", "src/damagotchi/singabout.ts", "src/shared/songmix.ts", "src/psyche/songstyle.ts", "src/game/save/growth.ts", "data/week.json",
    "src/damagotchi/bubbles.ts", "src/psyche/holidays.ts", "src/psyche/seasons.ts", "data/holidays.json", "data/seasons.json",
    # T-831: ONE MIND's core, whole; the Tiiny's app/src/mind is only its adapter
    *("src/psyche/mind/%s.ts" % n for n in ("types", "curve", "nature", "pushes", "push", "settle", "restless", "read", "hand", "pack", "index")),
    # T-831: MEMORY-LIT FEELINGS, whole, and the shared cases every copy of it runs
    *("src/psyche/mind/lit/%s.ts" % n for n in ("types", "shape", "memory", "inorder", "atonce", "callosum", "index")),
    "test/mind/lit-cases.json",
    # T-831 (the dreams plan, Task 9): the dreams, whole, and the signature a dream leaves; the Tiiny's app/src/dream is their adapter
    "src/damagotchi/dreams.ts", "src/psyche/dreamprint.ts",
)
# files the copies import for a type or one function, whose own imports reach the companion's server: the tool cuts
# the few lines needed out of the source (and fails if they are not there), rather than carry the rest
STANDINS = {
    "src/psyche/feelings.ts": (r"^export const AXES\b.*$", r"^export type (Axis|Push|Cause|Feelings)\b.*$"),   # voices.ts: a type
    "src/game/save/reader.ts": (r"^export const shinyOf\b[\s\S]*?;[ \t]*$",),                                  # ownsong.ts: one function
    "src/psyche/lean.ts": (r"^export type (Side|View)\b.*$", r"^export const TYPE_SIDE\b[\s\S]*?^};[ \t]*$"),          # T-831: each type's side, for memory's weights; dreams.ts: a type
    "src/psyche/dreamsigns.ts": (r"^export type (DreamSign|DreamSigns)\b.*$",),                                       # dreams.ts: a type
    "src/psyche/signs.ts": (r"^export type Sign\b.*$",),                                                               # dreamsigns' stand-in: a type
}
# a stand-in's own imports, for the types its cut lines name (the source imports them along with things that stay home)
STANDIN_IMPORTS = {
    "src/psyche/dreamsigns.ts": 'import type { Sign } from "./signs.js";',
}
# T-831 (the dreams plan, Task 9): a stand-in written here, not cut, for a source that is a class: only the shape of the methods the
# copied files call (dreams.ts: the journal's settings and the interaction log), each checked to be still in the source. The Tiiny
# calls none of the functions that take one: it keeps its dreams its own way (app/src/dream).
WRITTEN = {
    "src/shared/store.ts": ((r"^  getSetting\(key: string\): string \| null \{", r"^  setSetting\(key: string, value: string \| null\) \{",
                             r"^  interactionsSince\(since: Date, daemon: number \| null = null\): \{ at: string; kind: string; detail: string \| null \}\[\] \{",
                             r"^  logInteraction\(kind: string, detail: string \| null, at = new Date\(\), daemon: number \| null = null\) \{"),
                            "export type Store = {\n"
                            "  getSetting(key: string): string | null;\n"
                            "  setSetting(key: string, value: string | null): void;\n"
                            "  interactionsSince(since: Date, daemon?: number | null): { at: string; kind: string; detail: string | null }[];\n"
                            "  logInteraction(kind: string, detail: string | null, at?: Date, daemon?: number | null): void;\n"
                            "};"),
}
GENERATED = ("data/species.json", "data/songs.json")
VENDOR = "app/vendor/companion"
EXPECT = 399

# ---- base traits ----------------------------------------------------------------------------------------------------
# DRAFT (T-821's export replaces it): five traits each -6..6, by type, from what the bible says each type is (vision.md, the
# type clauses). The second type counts half. Written here, in one table, so it is easy to change.
TYPE_TRAITS = {
    #                         O   C   E   A   N
    "CONTENT":  {"O": -2, "C": 3, "E": 0, "A": 2, "N": -2},    # the thing itself, nothing read into it: plain, literal, steady
    "CONTEXT":  {"O": 4, "C": 0, "E": 1, "A": 1, "N": 1},      # the frame a thing is read in: sees meaning everywhere
    "EMERGENT": {"O": 5, "C": -3, "E": 2, "A": 0, "N": 1},     # nobody designed it and nobody can account for it
    "ENTROPY":  {"O": 2, "C": -5, "E": 3, "A": -1, "N": 3},    # noise and heat: loose, restless, easily upset
    "FLOW":     {"O": 1, "C": -2, "E": 2, "A": 3, "N": -2},    # everything running downhill: easygoing, warm
    "LOGIC":    {"O": 0, "C": 6, "E": -2, "A": -2, "N": -3},   # rules step by step: careful, a little cool, steady
    "LATENT":   {"O": 2, "C": 0, "E": -5, "A": 1, "N": 1},     # below the surface, unobserved: inward
    "FROZEN":   {"O": -5, "C": 2, "E": -3, "A": 0, "N": 2},    # locked to what it already saw: keeps to what it knows
    "STRATUM":  {"O": -2, "C": 4, "E": -2, "A": 2, "N": -4},   # the physical layer under everything: dependable, unshaken
    "GROWTH":   {"O": 4, "C": 2, "E": 2, "A": 3, "N": 2},      # fitting to whatever it is fed: eager, trusting, a little anxious
    "CORRUPT":  {"O": 2, "C": -4, "E": 1, "A": -4, "N": 4},    # tampered data: unreliable, sharp, on edge
    "SIGNAL":   {"O": 1, "C": -1, "E": 4, "A": 0, "N": 3},     # raw current before it is read: loud, jumpy
    "SWARM":    {"O": 0, "C": 1, "E": 5, "A": 3, "N": 1},      # many small agents: outgoing, together
    "LEGACY":   {"O": -4, "C": 4, "E": -1, "A": 3, "N": -1},   # old hardware still running: faithful, set in its ways, courteous
    "VECTOR":   {"O": 2, "C": 3, "E": 3, "A": -1, "N": -1},    # a direction in a space of meanings: purposeful, forward
    "HARDENED": {"O": -3, "C": 4, "E": -3, "A": -3, "N": -1},  # chosen to resist, gave up everything else: guarded, firm
    "OPAQUE":   {"O": 0, "C": 1, "E": -5, "A": -2, "N": 2},    # a box you cannot see inside: private, gives little away
    "ORACLE":   {"O": 5, "C": 0, "E": -2, "A": 0, "N": 0},     # (no daemon has it yet; the type exists)
}
TRAITS = ("O", "C", "E", "A", "N")
MOOD_AXES = ("glad", "mad", "sad", "afraid", "companionship", "belonging", "engagement", "excitement")


def round_half_away(x: float) -> int:
    return int(math.floor(abs(x) + 0.5)) * (1 if x >= 0 else -1)


def base_traits(types) -> dict:
    out = {}
    for t in TRAITS:
        v = 0.0
        for i, ty in enumerate(types[:2]):
            v += TYPE_TRAITS[ty][t] * (1 if i == 0 else 0.5)
        out[t] = max(-6, min(6, round_half_away(v)))
    return out


# ---- colour ---------------------------------------------------------------------------------------------------------
# OKLCH, so that lightness can move and hue and chroma stay (a colour that falls outside sRGB loses chroma, never hue)
def _lin(c: float) -> float:
    c /= 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _unlin(x: float) -> float:
    x = max(0.0, min(1.0, x))
    return 255 * (x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055)


def _hex_rgb(h: str):
    return int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)


def to_hex(rgb) -> str:
    return "#%02x%02x%02x" % tuple(int(round(max(0, min(255, v)))) for v in rgb)


def oklab(rgb):
    r, g, b = (_lin(v) for v in rgb)
    l_ = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ** (1 / 3)
    m_ = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ** (1 / 3)
    s_ = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ** (1 / 3)
    return (0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
            1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
            0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_)


def lch(colour):
    """(L, C, hue in degrees) of a hex string or an (r, g, b) tuple"""
    rgb = _hex_rgb(colour) if isinstance(colour, str) else colour
    L, a, b = oklab(rgb)
    return L, math.hypot(a, b), math.degrees(math.atan2(b, a)) % 360


def _rgb_linear(L, a, b):
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l, m, s = l_ ** 3, m_ ** 3, s_ ** 3
    return (4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)


def from_lch(L: float, C: float, h: float):
    """sRGB (0..255 floats) of an OKLCH colour; one outside the gamut keeps its lightness and hue and gives up chroma"""
    L = max(0.0, min(1.0, L))

    def at(c):
        return _rgb_linear(L, c * math.cos(math.radians(h)), c * math.sin(math.radians(h)))

    ok = lambda rgb: all(-1e-6 <= v <= 1 + 1e-6 for v in rgb)  # noqa: E731
    if not ok(at(C)):
        lo, hi = 0.0, C
        for _ in range(30):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if ok(at(mid)) else (lo, mid)
        C = lo
    return tuple(_unlin(v) for v in at(C))


def _luminance(hexcolour: str) -> float:
    r, g, b = (_lin(v) for v in _hex_rgb(hexcolour))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: str, b: str) -> float:
    """the WCAG 2 contrast ratio of two #rrggbb colours"""
    hi, lo = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def hue_gap(a: float, b: float) -> float:
    d = abs(a - b) % 360
    return min(d, 360 - d)


MARGIN = 4.5 + 0.05   # a little over, so that rounding to eight bits never lands under


def fit_lightness(L: float, C: float, h: float, against, target: float = MARGIN) -> str:
    """The colour (L, C, h), moved in lightness only -- as little as it takes, the way the background lets it -- until it
    reaches the target contrast against every colour in `against`. Hue is never touched; chroma only gives way at the
    edge of the gamut. Returns a hex."""
    def reach(l):
        hx = to_hex(from_lch(l, C, h))
        return hx, min(contrast(hx, a) for a in against)

    hx, ok = reach(L)
    if ok >= target:
        return hx
    black = min(contrast("#000000", a) for a in against)
    white = min(contrast("#ffffff", a) for a in against)
    for step in ((-0.004, 0.004) if black >= white else (0.004, -0.004)):
        l = L
        while 0 <= l <= 1:
            l += step
            hx, ok = reach(l)
            if ok >= target:
                return hx
    return "#000000" if black >= white else "#ffffff"


# ---- a sprite's palette ---------------------------------------------------------------------------------------------
# Find the sprite's colours (outline blacks, transparency and a flat background left out) and gather those of one hue, a body
# with its shadow and its belly, into a family. The family that covers most leads, its colourfulness counting for less than
# its area; then make a quiet background and card from the first, a bubble for the person from it, the daemon's bubble from
# the second (or the first again, for a creature of one colour), and move only lightness so every word reads.
CHROMA_MIN = 0.02      # below this a colour is a grey (OKLCH chroma)
CHROMA_MAX = 0.2       # more than this counts for no more
ONE_HUE = 25           # degrees: colours this near are one family
FIRST_SHARE = 0.05     # a colour with this share of the creature leads over a bigger grey


def sprite_colours(pixels):
    """[(weight, pixels, (L, C, h))]: the families of coloured, heaviest first; the same of the greys; and how many pixels counted"""
    counts = {}
    for px in pixels:
        if px[3] >= 128:
            counts[px[:3]] = counts.get(px[:3], 0) + 1
    coloured, greys, total = [], [], 0
    for rgb, n in sorted(counts.items()):
        L, C, h = lch(rgb)
        if L < 0.25 or (L < 0.32 and C < 0.03):   # outline: black and near-black
            continue
        total += n
        (coloured if C >= CHROMA_MIN else greys).append((n, L, C, h))
    coloured.sort(key=lambda c: -c[0] * c[2])
    families = []   # [hue, members]; the hue is that of the one that shows most
    for c in coloured:
        near = min(families, key=lambda f: hue_gap(f[0], c[3]), default=None)
        if near and hue_gap(near[0], c[3]) < ONE_HUE:
            near[1].append(c)
        else:
            families.append((c[3], [c]))
    out = [(sum(n * math.sqrt(min(C, CHROMA_MAX)) for n, _, C, _ in members), sum(m[0] for m in members), _middle(members)) for _, members in families]
    return sorted(out, key=lambda f: -f[0]), sorted(((n, n, (L, C, h)) for n, L, C, h in greys), key=lambda f: -f[0]), total


def _middle(members):
    """One colour for a family: each member counts by its area and by how colourful it is, so a pale belly does not wash it out"""
    weight = sum(n * C for n, _, C, _ in members)
    L = sum(n * C * L for n, L, C, _ in members) / weight
    C = sum(n * C * C for n, _, C, _ in members) / weight
    x = sum(n * C * math.cos(math.radians(h)) for n, _, C, h in members)
    y = sum(n * C * math.sin(math.radians(h)) for n, _, C, h in members)
    return L, C, math.degrees(math.atan2(y, x)) % 360


def pick(pixels):
    """(S1, S2): the two colours a palette is made from, each (L, C, h); S2 is None for a creature of one colour"""
    coloured, greys, total = sprite_colours(pixels)
    if coloured and (coloured[0][1] >= FIRST_SHARE * total or not greys):
        s1 = coloured[0]
    elif greys:
        s1 = ([g for g in greys if g[2][0] <= 0.93] or greys)[0]
    else:
        return (0.55, 0.0, 0.0), None
    for f in coloured:
        if f is not s1 and f[1] >= 0.03 * total and (s1 not in coloured or hue_gap(f[2][2], s1[2][2]) >= 35):
            return s1[2], f[2]
    return s1[2], None


def _clamp(x, lo, hi):
    return max(lo, min(hi, x))


def palettes(pixels) -> dict:
    """{light, dark}, each {bg, card, text, mine, mineText, theirs, theirsText, accent}, from (r, g, b, a) pixels"""
    (L1, C1, h1), s2 = pick(pixels)
    C1 = min(C1, CHROMA_MAX)
    L2, C2, h2 = s2 if s2 else (L1, C1, h1)
    C2 = min(C2, CHROMA_MAX)
    f1, f2 = _clamp(C1 / 0.02, 0, 1), _clamp(C2 / 0.02, 0, 1)   # a grey stays grey: no tint where there is no hue

    def make(light: bool) -> dict:
        bg = to_hex(from_lch(0.965 if light else 0.19, _clamp(C1 * 0.2, 0.012 * f1, 0.035), h1))
        card = to_hex(from_lch(0.925 if light else 0.25, _clamp(C1 * 0.3, 0.02 * f1, 0.06), h1))
        text = fit_lightness(0.22 if light else 0.94, min(C1 * 0.3, 0.04), h1, [bg, card])
        accent = fit_lightness(_clamp(L1, 0.35, 0.55) if light else _clamp(L1, 0.68, 0.85), C1, h1, [bg, card])
        mine = to_hex(from_lch(_clamp(L1, 0.42, 0.7) if light else _clamp(L1, 0.4, 0.68), C1, h1))
        want_light = contrast("#ffffff", mine) >= contrast("#000000", mine)
        mine_text = fit_lightness(0.97 if want_light else 0.14, min(C1 * 0.2, 0.03), h1, [mine])
        theirs = to_hex(from_lch(0.9 if light else 0.31, _clamp(C2 * 0.3, 0.025 * f2, 0.07), h2))
        theirs_text = fit_lightness(0.22 if light else 0.94, min(C2 * 0.3, 0.04), h2, [theirs])
        return {"bg": bg, "card": card, "text": text, "mine": mine, "mineText": mine_text, "theirs": theirs,
                "theirsText": theirs_text, "accent": accent}

    return {"light": make(True), "dark": make(False)}


# ---- reading the source ---------------------------------------------------------------------------------------------
class Refusal(Exception):
    pass


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def load_pixels(path: Path):
    from PIL import Image   # the tool's one import beyond the standard library
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    px = list(im.getdata())
    corners = {px[0], px[w - 1], px[(h - 1) * w], px[h * w - 1]}
    if len(corners) == 1 and px[0][3] == 255:    # a flat opaque background is not part of the creature
        bg = px[0]
        px = [(0, 0, 0, 0) if p == bg else p for p in px]
    return px


def dump_lines(obj, key_order=None) -> bytes:
    """one entry a line, so that a change is a line in a diff"""
    if isinstance(obj, list):
        body = ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in obj)
        return ("[\n" + body + "\n]\n").encode("utf-8")
    keys = key_order or list(obj)
    body = ",\n".join(json.dumps(k) + ":" + json.dumps(obj[k], ensure_ascii=False, separators=(",", ":")) for k in keys)
    return ("{\n" + body + "\n}\n").encode("utf-8")


def standin(rel: str, text: str) -> bytes:
    out = []
    for pattern in STANDINS[rel]:
        found = [m.group(0) for m in re.finditer(pattern, text, re.M)]
        if not found:
            raise Refusal("the companion's %s no longer has the lines the stand-in is cut from (%s): look at it, then at STANDINS" % (rel, pattern))
        out += found
    head = ("// STAND-IN, written by tools/copy_daemons.py from daemons-companion's server/%s -- only the lines the copied files use,\n"
            "// so the rest of that file's imports stay in the companion. Never edit it; run the tool.\n" % rel)
    if rel in STANDIN_IMPORTS:
        head += STANDIN_IMPORTS[rel] + "\n"
    return (head + "\n".join(out) + "\n").encode("utf-8")


def written(rel: str, text: str) -> bytes:
    patterns, body = WRITTEN[rel]
    for pattern in patterns:
        if not re.search(pattern, text, re.M):
            raise Refusal("the companion's %s no longer has what the written stand-in is the shape of (%s): look at it, then at WRITTEN" % (rel, pattern))
    head = ("// STAND-IN, written by tools/copy_daemons.py for daemons-companion's server/%s -- the shape of the few methods the copied\n"
            "// files call, checked against the source; nothing here calls them. Never edit it; run the tool.\n" % rel)
    return (head + body + "\n").encode("utf-8")


HARP_FIELDS = ("sample_rate", "root_midi", "loop_start", "loop_end", "attack_ms", "decay_ms", "sustain", "release_ms")


def harp(sounds: Path) -> bytes:
    """the instrument that plays a daemon's song: one note's WAV as base64, so it is there at once and in the tests, and how it is played"""
    try:
        how = json.loads((sounds / "instruments.json").read_text(encoding="utf-8"))["harp"]
        row = {k: how[k] for k in HARP_FIELDS}
        row["wav"] = base64.b64encode((sounds / how["file"]).read_bytes()).decode("ascii")
    except (OSError, KeyError, ValueError) as e:
        raise Refusal("the companion's harp (server/data/sounds) can't be read: %s" % e)
    return ("// Generated by tools/copy_daemons.py -- never edit. The companion's harp: one note (`wav`, base64) and how it is played.\n"
            "export const HARP = " + json.dumps(row, indent=1) + ";\n").encode("utf-8")


def build(source: Path, expect: int = EXPECT) -> dict:
    """{path relative to the repo: bytes} -- everything this tool owns, made in memory from the companion"""
    server = source / "server"
    species = json.loads((server / "data/species.json").read_text(encoding="utf-8"))
    songs = json.loads((server / "data/songs.json").read_text(encoding="utf-8"))
    kept = sorted((k for k, v in species.items() if str(v.get("said") or "").strip()), key=int)
    if len(kept) != expect:
        raise Refusal("found %d daemons with words of their own among %d rows, not %d: the source is not what this tool was written for"
                      % (len(kept), len(species), expect))
    out, rows, sprites = {}, [], []
    for k in kept:
        v = species[k]
        art = server / "data/art" / (slug(v["name"]) + ".png")
        if not art.is_file():
            raise Refusal("%s (#%s) has no sprite at %s" % (v["name"], k, art.relative_to(source)))
        forms = songs["songs"].get(k) or []
        if not forms or any(not (songs["parts"].get(f) or {}).get("notes") for f in forms):
            raise Refusal("%s (#%s) has no song" % (v["name"], k))
        unknown = [t for t in v["types"] if t not in TYPE_TRAITS]
        if unknown:
            raise Refusal("%s has a type with no row in TYPE_TRAITS: %s" % (v["name"], ", ".join(unknown)))
        p = base_traits(v["types"])
        out["app/data/sprites/%s.png" % k] = art.read_bytes()
        rows.append({"id": int(k), "name": v["name"], "types": v["types"], "category": v["category"],
                     "entry": " ".join(v["entry"]["CONTENT"].split()), "said": v["said"], "sprite": "sprites/%s.png" % k,
                     "palette": palettes(load_pixels(art)), "base": {"p": p}})  # T-831: its mood at rest the core works out from p
        sprites.append(k)
    out["app/data/daemons.json"] = dump_lines(rows)
    out["app/data/sprites.ts"] = (
        "// Generated by tools/copy_daemons.py -- never edit. React Native needs each image named by a static require.\n"
        "export const SPRITES: Record<number, number> = {\n"
        + "".join('  %s: require("./sprites/%s.png"),\n' % (k, k) for k in sprites) + "};\n").encode("utf-8")
    out["app/data/harp.ts"] = harp(server / "data/sounds")
    for rel in COPIES:
        f = server / rel
        if not f.is_file():
            raise Refusal("the companion has no server/%s" % rel)
        out["%s/%s" % (VENDOR, rel)] = f.read_bytes()
    for rel in STANDINS:
        f = server / rel
        if not f.is_file():
            raise Refusal("the companion has no server/%s" % rel)
        out["%s/%s" % (VENDOR, rel)] = standin(rel, f.read_text(encoding="utf-8"))
    for rel in WRITTEN:
        f = server / rel
        if not f.is_file():
            raise Refusal("the companion has no server/%s" % rel)
        out["%s/%s" % (VENDOR, rel)] = written(rel, f.read_text(encoding="utf-8"))
    sp = {k: {"name": species[k]["name"], "types": species[k]["types"], "category": species[k]["category"],
              "entry": species[k]["entry"], "said": species[k]["said"], "gender": species[k]["gender"]} for k in kept}
    out[VENDOR + "/data/species.json"] = dump_lines(sp, kept)
    keep = set(kept)
    parts = sorted({f for k in kept for f in songs["songs"][k]}, key=int)
    part_fields = ("name", "stage", "type", "key", "tonic", "minor", "bpm", "from", "to", "notes", "bass", "sung")
    small = {"ring": songs.get("ring"), "window": songs["window"], "static": songs["static"], "colours": songs.get("colours", {}),
             "binary": songs.get("binary", ""),
             "parts": {f: {x: songs["parts"][f][x] for x in part_fields if x in songs["parts"][f]} for f in parts},
             "songs": {k: songs["songs"][k] for k in kept},
             "summons": {k: x for k, x in (songs.get("summons") or {}).items() if k in keep},
             "shiny": {k: x for k, x in (songs.get("shiny") or {}).items() if k in set(parts)},
             "chorus": {k: x for k, x in (songs.get("chorus") or {}).items() if k in set(parts)}}
    small = {k: v for k, v in small.items() if v is not None}
    body = ",\n".join(json.dumps(k) + ":" + (
        "{\n" + ",\n".join(json.dumps(i) + ":" + json.dumps(x, ensure_ascii=False, separators=(",", ":")) for i, x in v.items()) + "\n}"
        if isinstance(v, dict) and k in ("parts", "songs", "summons", "shiny", "chorus", "colours")
        else json.dumps(v, ensure_ascii=False, separators=(",", ":"))) for k, v in small.items())
    out[VENDOR + "/data/songs.json"] = ("{\n" + body + "\n}\n").encode("utf-8")
    return out


def check_numbers(repo: Path, want: dict, renamed) -> None:
    """People's conversations, moods and voices are kept by a daemon's number: it must go on meaning that daemon."""
    at = repo / "app/data/daemons.json"
    if not at.is_file():
        return
    try:
        before = {r["id"]: r["name"] for r in json.loads(at.read_text(encoding="utf-8"))}
    except (OSError, ValueError, KeyError, TypeError):
        raise Refusal("app/data/daemons.json can't be read, so whether a number now means another daemon can't be told. Put it back from git.")
    after = {r["id"]: r["name"] for r in json.loads(want["app/data/daemons.json"])}
    wrong = [(i, name, after.get(i)) for i, name in sorted(before.items()) if after.get(i) != name and i not in renamed]
    if wrong:
        raise Refusal("these numbers would mean another daemon, and people's conversations are kept by number:\n"
                      + "".join("  %d is %s, and would be %s\n" % (i, was, now or "nobody") for i, was, now in wrong)
                      + "If it is the same daemon by a new name (or is meant to go), say so for each: --renamed %d" % wrong[0][0])


# ---- the secrets scan -----------------------------------------------------------------------------------------------
def find_patterns(path=None):
    """[(label, regex)] from the private patterns file, or None where it is not (a fresh clone, CI, a stranger's machine)"""
    p = Path(path) if path else Path(os.environ.get("DAEMONS_SECRETS_PATTERNS") or Path.home() / "Projects/DAEMONS/docs/private/secrets_patterns.txt")
    if not p.is_file():
        return None
    out, label = [], "SECRETS"
    for raw in p.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("## "):
            label = line[3:].strip()
        elif not line.startswith("#"):
            out.append((label, re.compile(line)))
    return out


def scan(name: str, text: str, patterns) -> list:
    return [(name, i) for i, line in enumerate(text.splitlines(), 1) if any(rx.search(line) for _, rx in patterns)]


def secrets_hits(root: Path, files, patterns) -> list:
    """[(file relative to root, row)] -- where a pattern matched; never what it matched"""
    hits = []
    for f in files:
        f = Path(f)
        if f.is_file():
            hits += scan(str(f.relative_to(root)), f.read_text(encoding="utf-8", errors="replace"), patterns)
    return hits


TEXT = {".json", ".ts", ".md", ".py", ".txt"}


def written_files(repo: Path) -> list:
    here = [repo / "tools/copy_daemons.py", repo / "tools/test_copy_daemons.py"]
    for base in (repo / "app/data", repo / "app/vendor/companion"):
        here += [p for p in sorted(base.rglob("*")) if p.is_file() and p.suffix in TEXT]
    return [p for p in here if p.is_file()]


# ---- the command ----------------------------------------------------------------------------------------------------
def owned_on_disk(repo: Path) -> set:
    mine = set()
    for base in ("app/data/sprites", VENDOR):
        for p in sorted((repo / base).rglob("*")) if (repo / base).is_dir() else []:
            rel = p.relative_to(repo).as_posix()
            if p.is_file() and rel != VENDOR + "/README.md":
                mine.add(rel)
    return mine


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Copy the daemons from daemons-companion and check the copies are current.")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="say what is stale, change nothing (default)")
    mode.add_argument("--write", action="store_true", help="make the copies current")
    ap.add_argument("--source", help="the daemons-companion checkout (default $DAEMONS_COMPANION, then ~/Projects/daemons-companion)")
    ap.add_argument("--repo", default=str(REPO), help="this repository (default: where this tool is)")
    ap.add_argument("--expect", type=int, default=EXPECT, help="how many daemons the source must hold (399)")
    ap.add_argument("--patterns", help="the secrets patterns file (default: the author's private one, if present)")
    ap.add_argument("--renamed", type=int, action="append", default=[], metavar="NUMBER", help="this number's new name is meant: it is the same daemon (may be given again)")
    a = ap.parse_args(argv)
    repo = Path(a.repo)
    source = Path(a.source or os.environ.get("DAEMONS_COMPANION") or Path.home() / "Projects/daemons-companion")
    if not (source / "server/data/species.json").is_file():
        print("copy_daemons: the source checkout is not here (looked for %s). Nothing was checked, so this is neither a pass nor a "
              "failure; run it where daemons-companion is, or give --source. Exit 2." % (source / "server/data/species.json"))
        return 2
    try:
        want = build(source, a.expect)
        check_numbers(repo, want, a.renamed)
        patterns = find_patterns(a.patterns)
        if patterns is None:
            print("copy_daemons: no secrets patterns file on this machine, so the secrets scan was skipped (it proves nothing here).")
        else:
            hits = []
            for rel, data in want.items():
                if Path(rel).suffix in TEXT:
                    hits += scan(rel, data.decode("utf-8"), patterns)
            if hits:
                print("copy_daemons: REFUSED, a secrets pattern matched what would be written (nothing is shown of it):")
                for name, row in hits[:20]:
                    print("  %s, row %d" % (name, row))
                return 3
    except Refusal as e:
        print("copy_daemons: refused: %s" % e)
        return 3
    stale = []
    for rel, data in want.items():
        p = repo / rel
        if not p.is_file():
            stale.append((rel, "missing"))
        elif p.read_bytes() != data:
            stale.append((rel, "differs"))
    stale += [(rel, "not from the source") for rel in sorted(owned_on_disk(repo) - set(want))]
    if a.write:
        for rel, why in stale:
            p = repo / rel
            if why == "not from the source":
                p.unlink()
            else:
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(want[rel])
        print("copy_daemons: wrote %d of %d files (%d daemons)." % (len([s for s in stale if s[1] != "not from the source"]), len(want), a.expect))
        return 0
    if stale:
        print("copy_daemons: STALE, %d of %d files are not what the companion gives now:" % (len(stale), len(want)))
        for rel, why in stale[:25]:
            print("  %s (%s)" % (rel, why))
        if len(stale) > 25:
            print("  ... and %d more" % (len(stale) - 25))
        print("Run: python3 tools/copy_daemons.py --write")
        return 1
    print("copy_daemons: current (%d files, %d daemons)." % (len(want), a.expect))
    return 0


if __name__ == "__main__":
    sys.exit(main())
