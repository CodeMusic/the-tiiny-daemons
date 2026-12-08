"""The pretend Tiiny's shelf of models: what `demo` downloads, loads, unloads and deletes."""
import unittest

from tiinygate.standin import Shelf


class ShelfTests(unittest.TestCase):
    def setUp(self):
        self.t = 0.0
        self.shelf = Shelf(download_s=100, load_s=4, now=lambda: self.t)

    def row(self, ident):
        return next((m for m in self.shelf.models(True) if m["id"] == ident), None)

    def test_a_download_goes_on_by_itself_and_ends_on_the_shelf(self):
        self.assertEqual(self.shelf.do("download", "Pretend/Small-Chat")[0], 200)
        self.t = 25
        self.assertEqual((self.row("Pretend/Small-Chat")["status"], self.row("Pretend/Small-Chat")["progress"]), ("downloading", 25.0))
        self.assertNotIn("Pretend/Small-Chat", [m["id"] for m in self.shelf.models(False)])
        self.assertEqual(self.shelf.do("download", "Pretend/Small-Chat")[0], 409)
        self.t = 100
        self.assertEqual(self.row("Pretend/Small-Chat")["status"], "downloaded")

    def test_a_download_can_be_cancelled_and_one_always_fails(self):
        self.shelf.do("download", "Pretend/Small-Chat")
        self.shelf.do("download", "Pretend/Bad-Luck")
        self.t = 10
        self.assertEqual(self.shelf.do("delete", "Pretend/Small-Chat")[0], 200)
        self.assertIsNone(self.row("Pretend/Small-Chat"))
        self.assertIsNotNone(self.row("Pretend/Bad-Luck"))
        self.t = 41
        self.assertIsNone(self.row("Pretend/Bad-Luck"))

    def test_loading_takes_a_while_and_needs_room(self):
        self.assertEqual(self.shelf.do("start", "Pretend/Voice-Design")[0], 200)
        self.assertEqual(self.row("Pretend/Voice-Design")["status"], "loading")
        self.t = 4
        self.assertEqual(self.row("Pretend/Voice-Design")["status"], "running")
        self.assertEqual(self.shelf.do("start", "Pretend/Music")[0], 200)
        self.assertEqual(self.shelf.do("start", "Pretend/Pictures")[0], 503)  # 47 + 7 + 40 + 23
        self.assertEqual(self.shelf.do("stop", "Pretend/Model-1")[0], 200)
        self.assertEqual(self.shelf.do("start", "Pretend/Pictures")[0], 200)

    def test_the_npu_says_who_is_there_and_who_is_busy(self):
        got = self.shelf.npu({"Pretend/Model-1": 2})
        self.assertEqual(got["occupants"][0]["activate_model"], [{"model_name": "Pretend/Model-1", "active_request_count": 2}])
        self.assertAlmostEqual(got["devices"][0]["mem_used_mb"], 49024 * .47)

    def test_the_store_is_as_long_and_as_heavy_as_the_real_one(self):
        rows = self.shelf.store()
        self.assertGreater(len(rows), 90)
        self.assertNotIn("size", rows[0])
        self.assertGreater(rows[0]["tags"][0]["size"], 0)
        self.assertEqual({r["model_id"]: r["status"] for r in rows}["Pretend/Model-1"], "running")

    def test_what_is_not_there(self):
        for what in ("start", "stop", "delete", "download"):
            self.assertEqual(self.shelf.do(what, "Pretend/None")[0], 404, what)


if __name__ == "__main__":
    unittest.main()
