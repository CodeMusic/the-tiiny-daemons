#!/usr/bin/env python3
"""Tests for copy_daemons.py. Run from the repository root:  python3 -m unittest discover -s tools -v

What needs nothing outside this repository: the checks on the data the tool wrote (399 rows, palettes, base values), the
palette maths on made-up sprites, and the secrets scan. What needs Pillow (the tool's one dependency beyond the standard
library, for reading the sprites): the tests that build a small stand-in for the companion checkout and run the tool
over it; they say so and skip when Pillow is missing. Nothing here reads the real companion checkout.
"""
import base64
import contextlib
import io
import json
import os
import re
import shutil
import struct
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import copy_daemons as cd  # noqa: E402

try:
    from PIL import Image
except ImportError:  # the tool itself needs it; the data tests do not
    Image = None

REPO = Path(__file__).resolve().parent.parent
DATA = REPO / "app" / "data"
VENDOR = REPO / "app" / "vendor" / "companion"
KEYS = ["bg", "card", "text", "mine", "mineText", "theirs", "theirsText", "accent"]
PAIRS = [("text", "bg"), ("text", "card"), ("mineText", "mine"), ("theirsText", "theirs"), ("accent", "bg"), ("accent", "card")]
HARP = {"sample_rate": 22050, "root_midi": 60, "loop_start": None, "loop_end": None, "attack_ms": 0, "decay_ms": 0, "sustain": 1.0, "release_ms": 250}
TRAITS = ["O", "C", "E", "A", "N"]
MOODS = ["glad", "mad", "sad", "afraid", "companionship", "belonging", "engagement", "excitement"]


def rows():
    return json.loads((DATA / "daemons.json").read_text(encoding="utf-8"))


def png_size(path):
    b = path.read_bytes()[:24]
    assert b[:8] == b"\x89PNG\r\n\x1a\n", path
    return struct.unpack(">II", b[16:24])


class TheData(unittest.TestCase):
    """What the tool wrote, as committed."""

    def test_399_rows_each_with_sprite_song_and_words(self):
        rs = rows()
        self.assertEqual(len(rs), 399)
        self.assertEqual(len({r["id"] for r in rs}), 399)
        songs = json.loads((VENDOR / "data" / "songs.json").read_text(encoding="utf-8"))
        for r in rs:
            self.assertEqual(sorted(r), sorted(["id", "name", "types", "category", "entry", "said", "sprite", "palette", "base"]))
            self.assertTrue(r["said"].strip(), r["id"])
            self.assertTrue(r["entry"].strip(), r["id"])
            self.assertIn(len(r["types"]), (1, 2))
            self.assertEqual(png_size(DATA / r["sprite"]), (64, 64), r["id"])
            forms = songs["songs"][str(r["id"])]
            self.assertTrue(forms, r["id"])
            for f in forms:
                self.assertTrue(songs["parts"][f]["notes"], f)

    def test_placeholders_are_left_out_by_a_rule_not_a_list(self):
        # the rule: a row with no words of its own (no `said`) is a placeholder; nothing of the kind is in the data
        species = json.loads((VENDOR / "data" / "species.json").read_text(encoding="utf-8"))
        self.assertEqual(len(species), 399)
        self.assertTrue(all(v["said"] for v in species.values()))
        self.assertEqual(sorted(species), sorted(str(r["id"]) for r in rows()))

    def test_every_palette_reads_in_light_and_dark(self):
        for r in rows():
            for scheme in ("light", "dark"):
                pal = r["palette"][scheme]
                self.assertEqual(sorted(pal), sorted(KEYS), (r["name"], scheme))
                for k in KEYS:
                    self.assertRegex(pal[k], r"^#[0-9a-f]{6}$")
                for fg, bg in PAIRS:
                    self.assertGreaterEqual(cd.contrast(pal[fg], pal[bg]), 4.5, (r["name"], scheme, fg, bg))

    def test_a_palette_is_quiet_where_it_should_be(self):
        for r in rows():
            light, dark = r["palette"]["light"], r["palette"]["dark"]
            self.assertGreater(cd.lch(light["bg"])[0], 0.9, r["name"])
            self.assertLess(cd.lch(dark["bg"])[0], 0.3, r["name"])
            for scheme in (light, dark):
                self.assertLess(cd.lch(scheme["bg"])[1], 0.06, r["name"])
                self.assertLess(cd.lch(scheme["card"])[1], 0.08, r["name"])

    def test_every_daemon_has_a_nature_of_its_own(self):
        natures = set()
        for r in rows():
            p = r["base"]["p"]
            self.assertEqual(sorted(r["base"]), ["p"], r["name"])  # T-831: its mood at rest is the core's to work out
            self.assertEqual(sorted(p), sorted(TRAITS))
            self.assertTrue(all(type(v) is int and -10 <= v <= 10 for v in p.values()), r["name"])
            natures.add(tuple(p[t] for t in TRAITS))
        self.assertEqual(len(natures), 399)  # DAEMONS docs/ocean.csv: no two species are the same

    def test_the_sprite_index_names_every_sprite_once(self):
        text = (DATA / "sprites.ts").read_text(encoding="utf-8")
        for r in rows():
            self.assertEqual(text.count('require("./%s")' % r["sprite"]), 1, r["id"])
        self.assertEqual(text.count("require("), 399)

    def test_the_harp_is_a_sound_the_app_can_play(self):
        harp = (DATA / "harp.ts").read_text(encoding="utf-8")
        wav = base64.b64decode(re.search(r'"wav":\s*"([^"]+)"', harp).group(1))
        self.assertEqual(wav[:4] + wav[8:12], b"RIFFWAVE")
        self.assertEqual(struct.unpack("<HHIIHH", wav[20:36])[:3], (1, 1, 22050))

    def test_the_vendored_readme_names_every_file_the_tool_vendors(self):
        readme = (VENDOR / "README.md").read_text(encoding="utf-8")
        for rel in list(cd.COPIES) + list(cd.STANDINS) + list(cd.WRITTEN) + list(cd.GENERATED):
            self.assertIn(rel, readme)

    def test_no_secrets_pattern_matches_what_was_written(self):
        patterns = cd.find_patterns()
        if patterns is None:
            self.skipTest("the secrets patterns are not on this machine, so this proved nothing here")
        hits = cd.secrets_hits(REPO, cd.written_files(REPO), patterns)
        self.assertEqual(hits, [])  # file and row only: a hit's text is never shown


class ThePalette(unittest.TestCase):
    def sprite(self, *blocks):
        """pixels as (r, g, b, a) tuples: blocks of (rgb, count)"""
        px = []
        for rgb, n in blocks:
            px += [rgb + (255,)] * n
        return px

    def test_a_red_creature_with_a_blue_eye_gets_both_in_their_places(self):
        px = self.sprite(((20, 20, 20), 500), ((200, 40, 40), 1500), ((230, 90, 80), 400), ((40, 80, 200), 300))
        pal = cd.palettes(px)
        for scheme in ("light", "dark"):
            hue_accent = cd.lch(pal[scheme]["accent"])[2]
            hue_theirs = cd.lch(pal[scheme]["theirs"])[2]
            self.assertLess(cd.hue_gap(hue_accent, cd.lch("#c82828")[2]), 12)
            self.assertLess(cd.hue_gap(hue_theirs, cd.lch("#2850c8")[2]), 25)

    def test_a_big_pale_body_leads_over_small_bright_horns(self):
        px = self.sprite(((16, 16, 16), 400), ((82, 107, 115), 390), ((198, 231, 239), 280), ((165, 206, 222), 250), ((231, 247, 247), 230),
                         ((173, 107, 49), 140), ((231, 206, 123), 80), ((99, 57, 33), 55))
        pal = cd.palettes(px)
        for scheme in ("light", "dark"):
            for k in ("accent", "mine"):
                self.assertLess(cd.hue_gap(cd.lch(pal[scheme][k])[2], cd.lch("#a5cede")[2]), 25, (scheme, k))
            self.assertLess(cd.hue_gap(cd.lch(pal[scheme]["theirs"])[2], cd.lch("#ad6b31")[2]), 25, scheme)

    def test_a_body_with_a_pale_belly_is_as_bright_as_its_body(self):
        px = self.sprite(((247, 231, 198), 460), ((222, 156, 41), 320), ((239, 198, 123), 270), ((16, 16, 16), 380))
        pal = cd.palettes(px)
        for scheme in ("light", "dark"):
            self.assertGreater(cd.lch(pal[scheme]["mine"])[1], 0.085, scheme)

    def test_a_grey_body_still_takes_the_colour_of_what_is_bright_on_it(self):
        px = self.sprite(((200, 200, 200), 1000), ((120, 120, 120), 400), ((210, 40, 40), 150))
        self.assertLess(cd.hue_gap(cd.lch(cd.palettes(px)["light"]["accent"])[2], cd.lch("#d22828")[2]), 12)

    def test_outline_blacks_and_transparency_do_not_count(self):
        px = self.sprite(((10, 10, 10), 3000), ((60, 160, 70), 400))
        px += [(255, 255, 255, 0)] * 2000
        pal = cd.palettes(px)
        self.assertLess(cd.hue_gap(cd.lch(pal["light"]["accent"])[2], cd.lch("#3ca046")[2]), 12)

    def test_a_grey_creature_stays_grey_and_still_reads(self):
        px = self.sprite(((120, 120, 124), 2000), ((170, 170, 176), 900), ((20, 20, 20), 300))
        pal = cd.palettes(px)
        for scheme in ("light", "dark"):
            self.assertLess(cd.lch(pal[scheme]["accent"])[1], 0.05)
            for fg, bg in PAIRS:
                self.assertGreaterEqual(cd.contrast(pal[scheme][fg], pal[scheme][bg]), 4.5)

    def test_a_one_coloured_creature_makes_every_part_of_its_hue(self):
        px = self.sprite(((30, 140, 120), 2500), ((20, 100, 85), 600), ((10, 10, 10), 200))
        pal = cd.palettes(px)
        want = cd.lch("#1e8c78")[2]
        for scheme in ("light", "dark"):
            for k in ("accent", "mine", "theirs"):
                self.assertLess(cd.hue_gap(cd.lch(pal[scheme][k])[2], want), 15, (scheme, k))

    def test_almost_nothing_to_go_on_still_gives_a_palette_that_reads(self):
        for px in ([], self.sprite(((0, 0, 0), 50)), self.sprite(((255, 255, 255), 50)), [(5, 5, 5, 0)] * 10):
            pal = cd.palettes(px)
            for scheme in ("light", "dark"):
                for fg, bg in PAIRS:
                    self.assertGreaterEqual(cd.contrast(pal[scheme][fg], pal[scheme][bg]), 4.5)

    def test_moving_lightness_keeps_the_hue(self):
        for h in range(0, 360, 15):
            for c in (0.06, 0.12, 0.2):
                for start in (0.2, 0.5, 0.8):
                    for against in (["#f5f5f5"], ["#1c1c1c"], ["#e9e0e0", "#fdfdfd"]):
                        moved = cd.fit_lightness(start, c, h, against)
                        self.assertGreaterEqual(min(cd.contrast(moved, a) for a in against), 4.5)
                        l2, c2, h2 = cd.lch(moved)
                        if c2 >= 0.05:
                            self.assertLess(cd.hue_gap(h2, h), 5, (h, c, start, against, moved))

    def test_contrast_is_the_wcag_ratio(self):
        self.assertAlmostEqual(cd.contrast("#000000", "#ffffff"), 21.0, places=2)
        self.assertAlmostEqual(cd.contrast("#777777", "#ffffff"), 4.48, places=2)


class TheNature(unittest.TestCase):
    def test_it_is_the_companions_own(self):
        n = {"O": 6, "C": -3, "E": 5, "A": 1, "N": 4}
        self.assertEqual(cd.nature_of({"name": "ALPHA", "nature": n}), n)

    def test_it_refuses_one_that_is_missing_or_not_whole(self):
        for bad in (None, {"O": 1}, {"O": 11, "C": 0, "E": 0, "A": 0, "N": 0}, {"O": 0.5, "C": 0, "E": 0, "A": 0, "N": 0}):
            with self.assertRaises(cd.Refusal) as e:
                cd.nature_of({"name": "ALPHA", "nature": bad})
            self.assertIn("ALPHA", str(e.exception))


class TheSecretsScan(unittest.TestCase):
    def test_a_hit_names_file_and_row_and_never_the_text(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "a.json").write_text('one\ntwo QQQ-NOT-A-SECRET three\n', encoding="utf-8")
            (root / "b.ts").write_text("nothing here\n", encoding="utf-8")
            pats = root / "patterns.txt"
            pats.write_text("## SECRETS\nQQQ-NOT-A-SECRET\n# a comment\n", encoding="utf-8")
            patterns = cd.find_patterns(pats)
            hits = cd.secrets_hits(root, [root / "a.json", root / "b.ts"], patterns)
            self.assertEqual(hits, [("a.json", 2)])

    def test_absent_patterns_are_none(self):
        self.assertIsNone(cd.find_patterns(Path("/nonexistent/patterns.txt")))


@unittest.skipIf(Image is None, "Pillow is not installed: the tool needs it to read sprites (pip install pillow); skipping the tests that run it")
class TheCheck(unittest.TestCase):
    """The tool over a small stand-in for the companion checkout."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.src = self.tmp / "companion"
        self.repo = self.tmp / "repo"
        (self.repo / "app").mkdir(parents=True)
        self.make_source()

    def make_source(self):
        server = self.src / "server"
        (server / "data" / "art").mkdir(parents=True)
        species = {}
        for i, (name, types, rgb) in enumerate([("ALPHA", ["FLOW"], (200, 40, 40)), ("BETA GAMMA", ["LOGIC", "SWARM"], (40, 160, 70)),
                                                ("DELTA", ["FROZEN"], (60, 80, 200))], start=1):
            species[str(i)] = {"name": name, "types": types, "category": "TEST", "entry": {"CONTENT": "Line one.\nLine two.", "CONTEXT": "Other."},
                               "gender": 255, "said": "I am %s." % name.lower(), "nature": {"O": i, "C": -i, "E": 0, "A": 2, "N": 0}, "art": {"front": None, "back": None}}
            im = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
            for x in range(8, 56):
                for y in range(8, 56):
                    im.putpixel((x, y), rgb + (255,))
            im.save(server / "data" / "art" / (name.lower().replace(" ", "_") + ".png"))
        species["4"] = {"name": "?", "types": [], "category": "?", "entry": {"CONTENT": "", "CONTEXT": ""}, "gender": 255, "art": {"front": None, "back": None}}
        species["5"] = {"name": "NOWORDS", "types": ["FLOW"], "category": "?", "entry": {"CONTENT": "", "CONTEXT": ""}, "gender": 255, "art": {"front": None, "back": None}}
        (server / "data" / "species.json").write_text(json.dumps(species), encoding="utf-8")
        part = {"name": "X", "stage": 1, "type": "FLOW", "key": "C major", "tonic": 0, "minor": False, "bpm": 90, "from": 1, "to": 16,
                "notes": [[60, 1.0, 0.1], [62, 1.0, 0.5]], "bass": [[36, 2.0]], "words": "quotation", "sung": [["la", 0], ["la.", 1]]}
        songs = {"_about": "x", "ring": 2.5, "window": 0.12, "static": {"candidates": [1, 2], "floor": 0}, "keys": {}, "spare": [], "colours": {"0": ["#B8443E"]},
                 "binary": "#52F77B", "parts": {k: dict(part, name=species[k]["name"]) for k in ("1", "2", "3", "5")},
                 "songs": {"1": ["1"], "2": ["1", "2"], "3": ["3"], "5": ["5"]}, "summons": {"1": [0, [0, 2]], "5": [0, [1]]}, "shiny": {"1": [[0, 61]], "5": [[0, 1]]},
                 "chorus": {"2": [{"notes": [[60, 1.0]], "bass": [[36, 2.0]], "tonic": 0, "minor": False, "key": "C major", "bpm": 90, "words": None}]}}
        (server / "data" / "songs.json").write_text(json.dumps(songs), encoding="utf-8")
        (server / "data" / "sounds").mkdir()
        (server / "data" / "sounds" / "harp.wav").write_bytes(b"RIFF a harp")
        (server / "data" / "sounds" / "instruments.json").write_text(json.dumps({"harp": dict(HARP, file="harp.wav", edition="CONTENT"), "flute": {}}))
        (server / "data" / "week.json").write_text('{"days": []}', encoding="utf-8")
        (server / "data" / "holidays.json").write_text('{"rows": []}', encoding="utf-8")
        (server / "data" / "seasons.json").write_text('{}', encoding="utf-8")
        (server / "data" / "nature_words.json").write_text('{"from": 3}', encoding="utf-8")
        (server / "data" / "mood_words.json").write_text('{"from": 2}', encoding="utf-8")
        for rel in cd.COPIES:
            p = server / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            if rel.startswith("test/"):   # T-831: the shared cases a copy runs
                p.write_text('{"cases": []}', encoding="utf-8")
            elif not rel.endswith(".json"):
                p.write_text("// %s\nexport const x = 1;\n" % rel, encoding="utf-8")
        (server / "src/psyche/lean.ts").write_text(
            'import { other } from "./elsewhere.js";\nexport type Side = "REASON" | "INSTINCT";\nexport type View = "HARMONIA" | "TECHNE";\n'
            'export const TYPE_SIDE: Record<string, Side> = {\n  FLOW: "INSTINCT",\n};\nexport const more = 1;\n', encoding="utf-8")
        (server / "src/psyche/dreamsigns.ts").write_text(
            'import { LEXICON, type Sign } from "./signs.js";\nexport type DreamSign = Sign & { glyph: string };\n'
            'export type DreamSigns = { signs: DreamSign[] };\nexport const more = LEXICON;\n', encoding="utf-8")
        (server / "src/psyche/signs.ts").write_text(
            'import { far } from "../far.js";\nexport type Sign = { sign: string };\nexport const LEXICON = far;\n', encoding="utf-8")
        (server / "src/shared").mkdir(parents=True, exist_ok=True)
        (server / "src/shared/store.ts").write_text(
            'import Database from "better-sqlite3";\nexport class Store {\n'
            '  logInteraction(kind: string, detail: string | null, at = new Date(), daemon: number | null = null) {\n  }\n'
            '  interactionsSince(since: Date, daemon: number | null = null): { at: string; kind: string; detail: string | null }[] {\n    return [];\n  }\n'
            '  getSetting(key: string): string | null {\n    return null;\n  }\n'
            '  setSetting(key: string, value: string | null) {\n  }\n}\n', encoding="utf-8")
        (server / "src/psyche/feelings.ts").write_text(
            'import type { Interaction } from "../damagotchi/life.js";\n'
            'export const AXES = ["glad", "mad"] as const;\nexport type Axis = (typeof AXES)[number];\n'
            'export type Push = Partial<Record<Axis, number>>;\nexport type Cause = { kind: string };\n'
            'export type Feelings = Record<Axis, number> & { strongest: Cause | null };\nexport const HALF_LIFE_MS = 1;\n', encoding="utf-8")
        (server / "src/game/save").mkdir(parents=True, exist_ok=True)
        (server / "src/game/save/reader.ts").write_text(
            'import layoutJson from "../../../data/save_layout.json";\n'
            'export const shinyOf = (personality: number, otId: number): boolean =>\n  (personality ^ otId) < 8;\n\nexport const other = 2;\n', encoding="utf-8")

    def run_tool(self, *args, expect=3):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = cd.main(["--source", str(self.src), "--repo", str(self.repo), "--expect", str(expect),
                            "--patterns", str(self.tmp / "none.txt")] + list(args))
        return code, out.getvalue() + err.getvalue()

    def test_write_then_check_is_current(self):
        code, written = self.run_tool("--write")
        self.assertEqual(code, 0, written)
        self.assertIn("skipped", written.lower())  # no secrets patterns here: said so, not passed in silence
        code, said = self.run_tool("--check")
        self.assertEqual(code, 0, said)
        d = json.loads((self.repo / "app/data/daemons.json").read_text(encoding="utf-8"))
        self.assertEqual([r["name"] for r in d], ["ALPHA", "BETA GAMMA", "DELTA"])
        self.assertEqual(d[1]["base"], {"p": {"O": 2, "C": -2, "E": 0, "A": 2, "N": 0}})  # T-831: no moods at rest
        self.assertTrue((self.repo / "app/data/sprites/2.png").exists())

    def test_the_harp_comes_with_how_it_is_played(self):
        self.run_tool("--write")
        text = (self.repo / "app/data/harp.ts").read_text(encoding="utf-8")
        harp = json.loads(text[text.index("= {") + 2:].strip().rstrip(";"))
        self.assertEqual(base64.b64decode(harp.pop("wav")), b"RIFF a harp")
        self.assertEqual(harp, HARP)

    def test_it_refuses_when_there_is_no_harp(self):
        (self.src / "server/data/sounds/harp.wav").unlink()
        code, said = self.run_tool("--write")
        self.assertEqual(code, 3)
        self.assertIn("harp", said)

    def test_the_mind_core_is_copied_whole(self):
        # T-831: ONE MIND's core, every file of it, so the Tiiny feels by the same rules as the companion
        core = ["types", "curve", "nature", "pushes", "push", "settle", "restless", "read", "hand", "pack", "words", "index"]
        self.assertEqual([r for r in cd.COPIES if r.startswith("src/psyche/mind/") and "/lit/" not in r], ["src/psyche/mind/%s.ts" % n for n in core])
        self.run_tool("--write")
        src = self.src / "server/src/psyche/mind/index.ts"
        out = self.repo / "app/vendor/companion/src/psyche/mind/index.ts"
        self.assertEqual(out.read_bytes(), src.read_bytes())
        src.write_text(src.read_text(encoding="utf-8") + "// moved on\n", encoding="utf-8")
        code, said = self.run_tool("--check")
        self.assertEqual(code, 1, said)
        self.assertIn("mind/index.ts", said)

    def test_the_dreams_get_their_stand_ins(self):
        # T-831 (the dreams plan, Task 9): dreams.ts's types come as stand-ins, and the store as the shape of its methods
        code, said = self.run_tool("--write")
        self.assertEqual(code, 0, said)
        signs = (self.repo / "app/vendor/companion/src/psyche/dreamsigns.ts").read_text(encoding="utf-8")
        self.assertIn('import type { Sign } from "./signs.js";', signs)
        self.assertNotIn("LEXICON", signs)
        store = (self.repo / "app/vendor/companion/src/shared/store.ts").read_text(encoding="utf-8")
        self.assertIn("export type Store = {", store)
        self.assertNotIn("better-sqlite3", store)

    def test_it_refuses_a_store_that_has_lost_a_method(self):
        src = self.src / "server/src/shared/store.ts"
        src.write_text(src.read_text(encoding="utf-8").replace("getSetting(", "readSetting("), encoding="utf-8")
        code, said = self.run_tool("--write")
        self.assertEqual(code, 3)
        self.assertIn("WRITTEN", said)

    def test_a_changed_copy_is_stale(self):
        self.run_tool("--write")
        target = self.repo / "app/vendor/companion/src/psyche/gender.ts"
        target.write_text(target.read_text(encoding="utf-8") + "// edited\n", encoding="utf-8")
        code, said = self.run_tool("--check")
        self.assertEqual(code, 1, said)
        self.assertIn("gender.ts", said)
        self.assertIn("stale", said.lower())

    def test_a_changed_sprite_a_missing_file_and_a_changed_row_are_stale(self):
        self.run_tool("--write")
        (self.repo / "app/data/sprites/1.png").write_bytes(b"not a png")
        self.assertEqual(self.run_tool("--check")[0], 1)
        self.run_tool("--write")
        (self.repo / "app/data/sprites.ts").unlink()
        code, said = self.run_tool("--check")
        self.assertEqual(code, 1)
        self.assertIn("sprites.ts", said)
        self.run_tool("--write")
        p = self.repo / "app/data/daemons.json"
        p.write_text(p.read_text(encoding="utf-8").replace("Line one.", "Line 1."), encoding="utf-8")
        self.assertEqual(self.run_tool("--check")[0], 1)

    def edit_species(self, work):
        p = self.src / "server/data/species.json"
        species = json.loads(p.read_text(encoding="utf-8"))
        work(species)
        p.write_text(json.dumps(species), encoding="utf-8")

    def test_it_refuses_to_give_a_number_to_another_daemon(self):
        self.run_tool("--write")
        before = (self.repo / "app/data/daemons.json").read_bytes()

        def swap(species):
            species["1"], species["3"] = species["3"], species["1"]
        self.edit_species(swap)
        for mode in ("--write", "--check"):
            code, said = self.run_tool(mode)
            self.assertEqual(code, 3, said)
            for words in ("1", "ALPHA", "3", "DELTA", "--renamed"):
                self.assertIn(words, said)
        self.assertEqual(self.run_tool("--write", "--renamed", "1")[0], 3, "each has to be said")
        self.assertEqual((self.repo / "app/data/daemons.json").read_bytes(), before)

    def test_a_renamed_daemon_passes_once_its_number_is_given(self):
        self.run_tool("--write")
        self.edit_species(lambda species: species["3"].update(name="EPSILON"))
        (self.src / "server/data/art/delta.png").rename(self.src / "server/data/art/epsilon.png")
        self.assertEqual(self.run_tool("--write")[0], 3)
        code, said = self.run_tool("--write", "--renamed", "3")
        self.assertEqual(code, 0, said)
        self.assertEqual(self.run_tool("--check")[0], 0)

    def test_it_refuses_to_lose_a_number(self):
        self.run_tool("--write")
        self.edit_species(lambda species: species["3"].pop("said"))
        code, said = self.run_tool("--write", expect=2)
        self.assertEqual(code, 3, said)
        self.assertIn("DELTA", said)

    def test_rows_that_cannot_be_read_are_not_taken_for_none(self):
        self.run_tool("--write")
        (self.repo / "app/data/daemons.json").write_text("[", encoding="utf-8")
        self.assertEqual(self.run_tool("--write")[0], 3)

    def test_a_new_number_is_no_trouble(self):
        self.run_tool("--write")
        self.edit_species(lambda species: species["5"].update(said="I am new.", nature=dict.fromkeys(TRAITS, 0)))
        (self.src / "server/data/art/nowords.png").write_bytes((self.src / "server/data/art/delta.png").read_bytes())
        code, said = self.run_tool("--write", expect=4)
        self.assertEqual(code, 0, said)

    def test_a_changed_source_makes_the_copies_stale(self):
        self.run_tool("--write")
        g = self.src / "server/src/psyche/gender.ts"
        g.write_text(g.read_text(encoding="utf-8") + "// new\n", encoding="utf-8")
        code, said = self.run_tool("--check")
        self.assertEqual(code, 1)
        self.assertIn("gender.ts", said)

    def test_no_source_checkout_is_said_plainly_with_its_own_exit_code(self):
        shutil.rmtree(self.src)
        code, said = self.run_tool("--check")
        self.assertEqual(code, 2, said)
        self.assertIn("not here", said)
        self.assertNotIn("Traceback", said)

    def test_it_refuses_when_it_does_not_find_the_count(self):
        code, said = self.run_tool("--write", expect=399)
        self.assertEqual(code, 3, said)
        self.assertIn("399", said)
        self.assertFalse((self.repo / "app/data/daemons.json").exists())

    def test_it_refuses_when_a_sprite_is_missing(self):
        (self.src / "server/data/art/delta.png").unlink()
        code, said = self.run_tool("--write")
        self.assertEqual(code, 3, said)
        self.assertIn("DELTA", said)

    def test_a_secrets_hit_stops_the_write_and_names_file_and_row_only(self):
        pats = self.tmp / "patterns.txt"
        pats.write_text("## SECRETS\nI am delta\\.\n", encoding="utf-8")
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = cd.main(["--source", str(self.src), "--repo", str(self.repo), "--expect", "3", "--patterns", str(pats), "--write"])
        self.assertEqual(code, 3)
        self.assertNotIn("I am delta", out.getvalue())
        self.assertRegex(out.getvalue(), r"(daemons|species)\.json.*row \d+")
        self.assertFalse((self.repo / "app/data/daemons.json").exists())


if __name__ == "__main__":
    unittest.main()
