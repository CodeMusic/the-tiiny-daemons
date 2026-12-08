#!/usr/bin/env python3
"""Tests for render_sung.py, against a pretend singing door. Run from the repository root:  python3 -m unittest discover -s tools"""
import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render_sung as rs  # noqa: E402

KEY = "a-key-for-tests-only"
REPO = Path(__file__).resolve().parent.parent


def m4a(size=1000):
    return (b"\0\0\0\x20ftypM4A " + b"x" * size)[:size]


class Door:
    """The singing door's contract (the companion's seer/singing/singing.py): each job done at the second look."""

    def __init__(self):
        self.asked, self.deleted, self.looks, self.most_at_once, self.open = [], [], {}, 0, set()
        self.file, self.fails, self.never, self.key, self.lost = m4a(), {}, set(), KEY, False
        self.on_make = lambda n: None
        self.queued, self.drops, self.drop_make = {}, {}, set()   # looks a job waits its turn; looks at it that are cut off; asks that are
        door = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def send(self, status, body, kind="application/json", length=None):
                data = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(status)
                self.send_header("content-type", kind)
                self.send_header("content-length", str(length or len(data)))
                self.end_headers()
                self.wfile.write(data)

            def keyed(self):
                ok = self.headers.get("authorization") == "Bearer " + door.key
                if not ok:
                    self.send(401, {"error": "a key"})
                return ok

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                if not self.keyed():
                    return
                door.asked.append(body)
                job = "%032x" % len(door.asked)
                door.open.add(job)
                door.most_at_once = max(door.most_at_once, len(door.open))
                door.on_make(len(door.asked))
                if len(door.asked) in door.drop_make:
                    return self.connection.close()
                self.send(202, {"job": job})

            def do_GET(self):
                if self.path == "/health":
                    return self.send(200, {"error": "", "jobs": 0})
                if not self.keyed():
                    return
                job = self.path.rsplit("/", 1)[1].replace(".m4a", "")
                if "/file/" in self.path:
                    return self.send(200, door.file, "audio/mp4", len(door.file) + 50 if door.lost else None)
                door.looks[job] = door.looks.get(job, 0) + 1
                n = int(job, 16)
                if door.looks[job] <= door.drops.get(n, 0):
                    return self.connection.close()
                if door.looks[job] <= door.queued.get(n, 0):
                    return self.send(200, {"job": job, "state": "queued", "error": None, "seconds": None})
                if door.looks[job] < 2 or n in door.never:
                    return self.send(200, {"job": job, "state": "making", "error": None, "seconds": None})
                door.open.discard(job)
                if n in door.fails:
                    return self.send(200, {"job": job, "state": "failed", "error": door.fails[n], "seconds": None})
                self.send(200, {"job": job, "state": "done", "error": None, "seconds": 9.3})

            def do_DELETE(self):
                if self.keyed():
                    door.deleted.append(self.path.rsplit("/", 1)[1])
                    self.send(200, {"gone": True})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = "http://127.0.0.1:%d" % self.server.server_port
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class Rendering(unittest.TestCase):
    def setUp(self):
        self.repo = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.repo, True)
        (self.repo / "app/data").mkdir(parents=True)
        (self.repo / "app/vendor/companion/data").mkdir(parents=True)
        self.parts = {str(i): {"name": n, "bpm": 96, "notes": [[65, 1.0, 0.1], [67, 1.5, 0.2]], "bass": [[41, 2.0]], "sung": [["La", 0], [n.lower() + ".", 1]]}
                      for i, n in ((1, "ALPHA"), (2, "BETA"), (3, "GAMMA"))}
        self.put()
        (self.repo / "app/data/daemons.json").write_text(json.dumps([{"id": int(i), "name": p["name"], "types": ["FLOW"], "category": "TEST"} for i, p in self.parts.items()]))
        self.door = Door()
        self.addCleanup(self.door.close)
        patch = mock.patch.object(rs, "recipes", lambda repo, rows: {r["id"]: "A voice like %s." % r["name"] for r in rows})
        patch.start()
        self.addCleanup(patch.stop)

    def put(self):
        (self.repo / "app/vendor/companion/data/songs.json").write_text(json.dumps({"ring": 2.5, "parts": self.parts}))

    def run_tool(self, *args, key=KEY, door=None):
        out = io.StringIO()
        env = {k: v for k, v in os.environ.items() if k not in ("SINGING_KEY", "LITELLM_KEY")}
        if key is not None:
            env["SINGING_KEY"] = key
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out), mock.patch.dict(os.environ, env, clear=True):
            code = rs.main(["--repo", str(self.repo), "--door", door or self.door.url, "--look", "0.01"] + list(args))
        self.assertNotIn(KEY, out.getvalue())
        return code, out.getvalue()

    @property
    def sung(self):
        d = self.repo / "app/data/sung"
        return sorted(p.name for p in d.iterdir() if p.suffix != ".json") if d.is_dir() else []

    def index(self):
        return (self.repo / "app/data/sung.ts").read_text()

    def test_unasked_it_only_says_what_it_would_do(self):
        code, said = self.run_tool(key=None)
        self.assertEqual((code, self.door.asked, self.sung), (0, [], []))
        for words in ("3", "ALPHA", "nothing was", "MB"):
            self.assertIn(words, said)
        self.assertFalse((self.repo / "app/data/sung.ts").exists())

    def test_it_asks_for_one_part_at_a_time_and_keeps_it(self):
        code, said = self.run_tool("--write", "gamma", "ALPHA")
        self.assertEqual(code, 0, said)
        self.assertEqual(self.sung, ["1.m4a", "3.m4a"])
        self.assertEqual((self.repo / "app/data/sung/1.m4a").read_bytes(), m4a())
        self.assertEqual(self.door.most_at_once, 1)
        self.assertEqual(self.door.asked[1], {"recipe": "A voice like ALPHA.", "bpm": 96, "ring": 2.5, "notes": [[65, 1.0], [67, 1.5]], "sung": [["La", 0], ["alpha.", 1]]})
        self.assertEqual(len(self.door.deleted), 2)  # nothing is left at the door
        self.assertEqual([self.index().count('%d: require("./sung/%d.m4a")' % (i, i)) for i in (1, 2, 3)], [1, 0, 1])

    def test_everything_has_to_be_asked_for(self):
        code, said = self.run_tool("--write")
        self.assertEqual((code, self.door.asked), (2, []))
        self.assertIn("--all", said)
        self.assertEqual(self.run_tool("--write", "--all")[0], 0)
        self.assertEqual(len(self.sung), 3)

    def test_a_name_it_does_not_know_is_said_and_nothing_is_asked(self):
        code, said = self.run_tool("--write", "ALPHA", "NOBODY")
        self.assertEqual((code, self.door.asked), (2, []))
        self.assertIn("NOBODY", said)

    def test_it_goes_on_from_where_it_stopped(self):
        def stop(n):
            if n == 2:
                raise KeyboardInterrupt
        real = rs.render
        done = []

        def once(*a, **k):
            stop(len(done) + 1)
            done.append(1)
            return real(*a, **k)
        with mock.patch.object(rs, "render", once):
            code, said = self.run_tool("--write", "--all")
        self.assertEqual(code, 130)
        self.assertEqual(self.sung, ["1.m4a"])
        self.assertIn("1.m4a", self.index())
        self.assertEqual(self.run_tool("--write", "--all")[0], 0)
        self.assertEqual([b["recipe"] for b in self.door.asked], ["A voice like %s." % n for n in ("ALPHA", "BETA", "GAMMA")])
        self.run_tool("--write", "--all")
        self.assertEqual(len(self.door.asked), 3)

    def test_one_whose_song_has_changed_is_sung_again_and_not_used_until_it_is(self):
        self.run_tool("--write", "--all")
        self.parts["2"]["sung"][0][0] = "Lo"
        self.put()
        self.assertIn("BETA", self.run_tool()[1])
        self.door.fails = {4: "a bad cut"}
        self.run_tool("--write", "--all")
        self.assertNotIn("2.m4a", self.index())
        self.run_tool("--write", "--all")
        self.assertEqual([b["sung"][0][0] for b in self.door.asked], ["La", "La", "La", "Lo", "Lo"])
        self.assertIn("2.m4a", self.index())

    def test_no_key_or_a_wrong_one_stops_it(self):
        code, said = self.run_tool("--write", "--all", key=None)
        self.assertEqual((code, self.door.asked), (2, []))
        self.assertIn("SINGING_KEY", said)
        self.door.key = "another"
        code, said = self.run_tool("--write", "--all")
        self.assertEqual((code, self.sung), (2, []))
        self.assertIn("key", said)

    def test_a_key_that_is_no_key_is_never_shown(self):
        code, said = self.run_tool("--write", "--all", key="two\nlines-of-secret")
        self.assertEqual(code, 2)
        self.assertNotIn("secret", said)

    def test_no_door_is_said_plainly(self):
        code, said = self.run_tool("--write", "--all", door="http://127.0.0.1:9")
        self.assertEqual((code, self.sung), (2, []))
        self.assertIn("door", said)
        self.assertNotIn("Traceback", said)

    def test_no_voice_stops_it_once_a_second_has_been_tried(self):
        self.door.fails = {1: "the voice answered 503", 2: "the voice answered 503"}
        code, said = self.run_tool("--write", "--all")
        self.assertEqual((code, len(self.door.asked), self.sung), (2, 2, []))
        self.assertIn("the voice answered 503", said)

    def test_one_that_the_voice_will_not_say_is_passed_over(self):
        for n in (1, 2):
            with self.subTest(n):
                shutil.rmtree(self.repo / "app/data/sung", True)
                self.door.asked.clear()
                self.door.looks.clear()
                self.door.fails = {n: "the voice answered 500"}
                code, _ = self.run_tool("--write", "--all")
                self.assertEqual((code, self.sung), (1, ["%d.m4a" % i for i in (1, 2, 3) if i != n]))

    def test_what_stopped_it_is_tried_last_the_next_time(self):
        bad = {"ALPHA", "BETA"}
        self.door.on_make = lambda n: self.door.fails.update({n: "the voice answered 500"} if self.door.asked[-1]["recipe"][13:-1] in bad else {})
        self.assertEqual((self.run_tool("--write", "--all")[0], self.sung), (2, []))
        self.assertEqual((self.run_tool("--write", "--all")[0], self.sung), (2, ["3.m4a"]))
        bad.clear()
        self.assertEqual((self.run_tool("--write", "--all")[0], len(self.sung)), (0, 3))

    def test_a_look_that_is_cut_off_is_tried_again(self):
        self.door.drops = {1: 3}
        code, said = self.run_tool("--write", "--all")
        self.assertEqual((code, len(self.door.asked), len(self.sung)), (0, 3, 3), said)

    def test_a_door_that_stays_shut_is_given_up(self):
        self.door.drops = {1: 1000}
        code, said = self.run_tool("--write", "--all")
        self.assertEqual((code, len(self.door.asked)), (2, 1))
        self.assertIn("doesn't answer", said)

    def test_an_ask_that_is_cut_off_fails_that_one_only(self):
        self.door.drop_make = {1}
        self.assertEqual((self.run_tool("--write", "--all")[0], self.sung), (1, ["2.m4a", "3.m4a"]))

    def test_waiting_for_the_one_before_is_not_held_against_the_next(self):
        self.door.never = {1}
        self.door.queued = {2: 60}
        code, said = self.run_tool("--write", "--all", "--minutes", "0.005")
        self.assertEqual((code, self.sung), (1, ["2.m4a", "3.m4a"]), said)

    def test_one_whose_turn_never_comes_is_given_up_and_taken_out_of_the_queue(self):
        self.door.queued = {1: 100000}
        code, said = self.run_tool("--write", "--queue", "0.005", "ALPHA")
        self.assertEqual((code, self.sung, self.door.deleted), (1, [], ["%032x" % 1]))
        self.assertIn("busy", said)

    def test_the_index_can_be_put_right_with_no_door(self):
        self.run_tool("--write", "--all")
        (self.repo / "app/data/sung/2.m4a").unlink()
        self.assertEqual(self.run_tool("--index", key=None, door="http://127.0.0.1:9")[0], 0)
        self.assertNotIn("2.m4a", self.index())
        self.assertIn("3.m4a", self.index())
        (self.repo / "app/data/sung/3.m4a").unlink()
        self.assertEqual(self.run_tool("--write", "--all", key=None)[0], 2)
        self.assertNotIn("3.m4a", self.index())

    def test_one_that_fails_is_passed_over_and_told_of(self):
        self.door.fails = {2: "a bad cut"}
        code, said = self.run_tool("--write", "--all")
        self.assertEqual((code, self.sung), (1, ["1.m4a", "3.m4a"]))
        self.assertIn("BETA", said)
        self.assertIn("a bad cut", said)

    def test_three_that_fail_together_stop_it(self):
        with mock.patch.object(rs, "IN_A_ROW", 2):
            self.door.fails = {1: "a bad cut", 2: "a bad cut"}
            self.assertEqual((self.run_tool("--write", "--all")[0], len(self.door.asked)), (1, 2))

    def test_one_that_takes_too_long_is_given_up(self):
        self.door.never = {1}
        code, said = self.run_tool("--write", "--minutes", "0.005", "ALPHA")
        self.assertEqual((code, self.sung), (1, []))
        self.assertIn("too long", said)

    def test_what_is_not_a_sound_or_not_all_of_it_is_not_kept(self):
        for file, lost in ((b"<html>no</html>", False), (b"", False), (m4a(), True)):
            self.door.file, self.door.lost = file, lost
            self.assertEqual(self.run_tool("--write", "ALPHA")[0], 1)
            self.assertEqual(self.sung, [])

    def test_it_stops_before_too_much(self):
        self.door.file = m4a(400_000)
        code, said = self.run_tool("--write", "--all", "--most", "1")
        self.assertEqual((code, self.sung), (3, ["1.m4a", "2.m4a"]))
        self.assertIn("1 MB", said)
        self.assertEqual((self.run_tool("--write", "--all", "--most", "0.5")[0], len(self.door.asked)), (3, 3))  # over already: none is asked for

    def test_what_an_interruption_left_is_cleared_away(self):
        (self.repo / "app/data/sung").mkdir()
        (self.repo / "app/data/sung/2.m4a.part").write_bytes(b"half")
        (self.repo / "app/data/sung/2.m4a").write_bytes(m4a())  # nothing says what it was sung from
        self.run_tool("--write", "ALPHA")
        self.assertEqual(self.sung, ["1.m4a", "2.m4a"])
        self.assertNotIn("2.m4a", self.index())


class TheRealOnes(unittest.TestCase):
    """What is in the repository: nothing is asked of any door."""

    def test_every_part_is_one_the_door_takes(self):
        rows = rs.daemons(REPO)
        bodies = rs.bodies(REPO, rows, {r["id"]: "x" for r in rows})
        self.assertEqual(len(bodies), 399)
        for b in bodies.values():
            self.assertTrue(1 <= len(b["notes"]) <= 64 and 1 <= len(b["sung"]) <= 48)
            self.assertTrue(all(24 <= m <= 108 and 0 < x <= 16 for m, x in b["notes"]))
            self.assertLess(len(json.dumps(b)), 16 * 1024)

    def test_the_index_names_only_files_that_are_there(self):
        import re
        for rel in re.findall(r'require\("\./(sung/\d+\.m4a)"\)', (REPO / "app/data/sung.ts").read_text()):
            self.assertTrue((REPO / "app/data" / rel).is_file(), rel)

    @unittest.skipUnless(shutil.which("node"), "node is not installed, and the recipes are in TypeScript")
    def test_the_recipes_are_the_companions(self):
        rows = rs.daemons(REPO)
        told = rs.recipes(REPO, rows)
        self.assertEqual(set(told), {r["id"] for r in rows})
        self.assertIn("It is a portable creature.", told[1])
        self.assertTrue(told[1].startswith("A reedy voice, very high and small"))
        self.assertFalse([t for t in told.values() if "daemon" in t.lower()])


if __name__ == "__main__":
    unittest.main()
