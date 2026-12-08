import json
import multiprocessing
import os
import stat
import tempfile
import threading
import unittest

import support  # noqa: F401
from tiinygate.phones import Limiter, Phones, Unreadable


class Clock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


def _pair_in_child(path, code, name, q):
    q.put(Phones(path).pair(code, name) is not None)


class PhonesTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = os.path.join(self.tmp.name, "state", "phones.json")
        self.clock = Clock()
        self.phones = Phones(self.path, now=self.clock)

    def test_file_is_0600(self):
        self.phones.code("chat")
        if os.name == "nt":
            self.skipTest("modes are best effort on Windows")
        self.assertEqual(stat.S_IMODE(os.stat(self.path).st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(os.stat(os.path.dirname(self.path)).st_mode), 0o700)

    def test_code_shape(self):
        code = self.phones.code("owner")
        self.assertEqual(len(code), 8)
        self.assertTrue(set(code) <= set("23456789ABCDEFGHJKMNPQRSTUVWXYZ"))

    def test_code_works_once(self):
        code = self.phones.code("chat")
        got = self.phones.pair(code, "Anna")
        self.assertIsNotNone(got)
        key, kind = got
        self.assertEqual(kind, "chat")
        self.assertIsNone(self.phones.pair(code, "Ben"))
        self.assertEqual(self.phones.check(key).name, "Anna")

    def test_code_typed_loosely(self):
        code = self.phones.code("owner")
        typed = (code[:4] + " - " + code[4:]).lower()
        self.assertEqual(self.phones.pair(typed, "Anna")[1], "owner")

    def test_code_dies_after_600_seconds(self):
        code = self.phones.code("chat")
        self.clock.t += 601
        self.assertIsNone(self.phones.pair(code, "Anna"))
        code = self.phones.code("chat")
        self.clock.t += 599
        self.assertIsNotNone(self.phones.pair(code, "Anna"))

    def test_only_hash_is_stored(self):
        code = self.phones.code("chat")
        key, _ = self.phones.pair(code, "Anna")
        code2 = self.phones.code("owner")
        with open(self.path) as f:
            text = f.read()
        self.assertNotIn(key, text)
        self.assertNotIn(code2, text)
        self.assertNotIn(code, text)
        self.assertGreater(len(json.loads(text)["phones"][0]["key_hash"]), 30)

    def test_revoked_key_refused(self):
        key, _ = self.phones.pair(self.phones.code("chat"), "Anna")
        self.assertTrue(self.phones.revoke("Anna"))
        self.assertIsNone(self.phones.check(key))
        self.assertFalse(self.phones.revoke("Anna"))

    def test_other_process_sees_changes(self):
        other = Phones(self.path, now=self.clock)
        key, _ = self.phones.pair(self.phones.code("chat"), "Anna")
        self.assertIsNotNone(other.check(key))
        other.revoke("Anna")
        self.assertIsNone(self.phones.check(key))

    def test_names_are_unique_trimmed_and_clean(self):
        names = []
        for _ in range(3):
            self.phones.pair(self.phones.code("chat"), "Anna")
        names = [p.name for p in self.phones.list()]
        self.assertEqual(names, ["Anna", "Anna 2", "Anna 3"])
        self.phones.pair(self.phones.code("chat"), "x" * 100)
        self.phones.pair(self.phones.code("chat"), "bad\x00\n\x1bname")
        names = [p.name for p in self.phones.list()]
        self.assertIn("x" * 40, names)
        self.assertIn("badname", names)
        self.phones.pair(self.phones.code("chat"), "x" * 100)
        self.assertTrue(all(len(n) <= 40 for n in [p.name for p in self.phones.list()]))

    def test_check_rejects_junk(self):
        self.assertIsNone(self.phones.check(""))
        self.assertIsNone(self.phones.check("nope"))
        self.assertIsNone(self.phones.check(None))

    def test_simultaneous_pairings_use_a_code_once(self):
        code = self.phones.code("chat")
        results = []
        barrier = threading.Barrier(8)

        def go(i):
            barrier.wait()
            results.append(Phones(self.path, now=self.clock).pair(code, "P%d" % i))

        ts = [threading.Thread(target=go, args=(i,)) for i in range(8)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertEqual(len([r for r in results if r]), 1)

    def test_two_processes_use_a_code_once(self):
        # the children use the real clock, so mint on it too
        code = Phones(self.path).code("chat")
        ctx = multiprocessing.get_context("spawn")
        q = ctx.Queue()
        ps = [ctx.Process(target=_pair_in_child, args=(self.path, code, "P%d" % i, q)) for i in range(4)]
        for p in ps:
            p.start()
        for p in ps:
            p.join(30)
        wins = [q.get(timeout=5) for _ in ps]
        self.assertEqual(sum(wins), 1)

    def test_a_damaged_file_lets_nobody_in_and_is_left_alone(self):
        key = self.phones.pair(self.phones.code("owner"), "A")[0]
        with open(self.path) as f:
            good = json.load(f)
        one = good["phones"][0]
        damaged = ["", "   ", "{ nope", "null", "[]", "{}", '"x"', '{"phones": []}', '{"phones": {}, "codes": []}', '{"phones": [3], "codes": []}',
                   '{"phones": [], "codes": [{}]}', "[" * 100000,
                   '{"phones": "", "codes": ""}', '{"phones": [], "codes": {}}', json.dumps({"phones": [one], "codes": ""}),
                   json.dumps({"phones": [[one]], "codes": []}), json.dumps({"phones": [dict(one, paired_at=True)], "codes": []}),
                   json.dumps({"phones": [dict(one, kind="king")], "codes": []}), json.dumps({"phones": [dict(one, key_hash=None)], "codes": []}),
                   json.dumps({"phones": [one], "codes": [{"hash": "x", "kind": "owner", "expires": "soon"}]})]
        for text in damaged + [b"\xff\xfe\x00"]:
            with open(self.path, "wb") as f:
                f.write(text if isinstance(text, bytes) else text.encode())
            for ask in (lambda: self.phones.check(key), lambda: self.phones.code("owner"), lambda: self.phones.pair("ABCDEFGH", "x"),
                        lambda: self.phones.revoke("A"), self.phones.list):
                with self.assertRaises(Unreadable, msg=text[:60]):
                    ask()
            with open(self.path, "rb") as f:
                self.assertEqual(f.read(), text if isinstance(text, bytes) else text.encode())

    def test_bad_kind_refused(self):
        with self.assertRaises(ValueError):
            self.phones.code("admin")


class LimiterTests(unittest.TestCase):
    def test_ten_failures_in_ten_minutes_blocks_all_pairing_for_ten_minutes(self):
        clock = Clock()
        lim = Limiter(clock)
        for i in range(9):
            lim.failed("pairing")
            clock.t += 10
        self.assertTrue(lim.ok("pairing"))
        lim.failed("pairing")
        self.assertFalse(lim.ok("pairing"))
        clock.t += 599
        self.assertFalse(lim.ok("pairing"))
        clock.t += 2
        self.assertTrue(lim.ok("pairing"))

    def test_failures_older_than_ten_minutes_are_forgotten(self):
        clock = Clock()
        lim = Limiter(clock)
        for _ in range(9):
            lim.failed("pairing")
        clock.t += 601
        lim.failed("pairing")
        self.assertTrue(lim.ok("pairing"))

    def test_bad_keys_never_block_a_good_key(self):
        clock = Clock()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        phones = Phones(os.path.join(tmp.name, "p.json"), now=clock)
        key, _ = phones.pair(phones.code("chat"), "Anna")
        lim = Limiter(clock)
        for _ in range(500):
            self.assertIsNone(phones.check("wrong-key"))
        self.assertTrue(lim.ok("pairing"))
        self.assertIsNotNone(phones.check(key))

    def test_thread_safe(self):
        lim = Limiter(Clock())
        ts = [threading.Thread(target=lambda: [lim.failed("pairing") for _ in range(50)]) for _ in range(4)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        self.assertFalse(lim.ok("pairing"))


if __name__ == "__main__":
    unittest.main()
