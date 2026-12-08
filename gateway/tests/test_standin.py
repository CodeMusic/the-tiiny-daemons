"""The pretend Tiiny's shelf of models: what `demo` downloads, loads, unloads and deletes."""
import unittest

import io
import json
import urllib.error
import urllib.request
import wave

from tiinygate import standin
from tiinygate.standin import MUSIC, VOICE, Shelf


class AsTheRealOneDoes(unittest.TestCase):
    def ask(self, srv, path, body=None):
        req = urllib.request.Request(srv.url + path, body and json.dumps(body).encode(), {"Authorization": "Bearer " + standin.KEY})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def start(self, **kw):
        srv = standin.start(**kw)
        self.addCleanup(srv.stop)
        return srv

    def test_a_chat_with_no_model_is_refused(self):
        srv = self.start()
        for more in ({}, {"model": ""}):
            status, body = self.ask(srv, "/v1/chat/completions", {"messages": [], "stream": True, **more})
            self.assertEqual(status, 400)
            self.assertIn(b"model: Field required", body)
        self.assertEqual(self.ask(srv, "/v1/chat/completions", {"messages": [], "stream": True, "model": "x"})[0], 200)

    def test_the_openai_list_is_the_loaded_chat_models(self):
        shelf = Shelf()
        srv = self.start(shelf=shelf)
        ids = lambda: [m["id"] for m in json.loads(self.ask(srv, "/v1/models")[1])["data"]]
        shelf.here[VOICE] = shelf.now() - 60
        self.assertEqual(ids(), ["Pretend/Model-1"])
        shelf.do("stop", "Pretend/Model-1")
        self.assertEqual(ids(), [])

    def test_speaking_needs_its_model_loaded_and_told_how_to_sound(self):
        shelf = Shelf()
        srv = self.start(shelf=shelf)
        say = lambda **more: self.ask(srv, "/v1/audio/speech", {"model": VOICE, "input": "Hello.", "voice": "default", **more})
        self.assertEqual(VOICE, "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign")
        self.assertNotIn(VOICE, [m["id"] for m in shelf.models(False)])  # to be downloaded first
        self.assertEqual(say(instructions="low")[0], 503)
        shelf.here[VOICE] = None
        self.assertEqual(say(instructions="low")[0], 503)
        shelf.here[VOICE] = shelf.now() - 60
        self.assertEqual(say()[0], 500)
        lasts = []
        for words in ("Hello.", "Hello. " * 8):
            status, body = say(instructions="low", input=words)
            self.assertEqual(status, 200)
            with wave.open(io.BytesIO(body)) as w:
                lasts.append(w.getnframes() / w.getframerate())
                loudest = max(memoryview(w.readframes(w.getnframes())).cast("h"))
            self.assertTrue(0 < loudest < 2000, loudest)  # it can be heard, and nobody is startled
        self.assertTrue(.3 < lasts[0] < lasts[1] < 10, lasts)

    def test_a_song_needs_its_model_loaded_and_is_as_long_as_asked(self):
        shelf = Shelf()
        srv = self.start(shelf=shelf)
        make = lambda: self.ask(srv, "/v1/music/generate/wav", {"model": MUSIC, "config": {"lyrics": "la", "seconds_total": 12}})
        self.assertEqual(MUSIC, "ACE-Step/AceStep-XL-Turbo")
        self.assertEqual(make()[0], 503)
        shelf.here[MUSIC] = shelf.now() - 60
        status, body = make()
        self.assertEqual(status, 200)
        with wave.open(io.BytesIO(body)) as w:
            self.assertAlmostEqual(w.getnframes() / w.getframerate(), 12, places=1)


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
        self.shelf.here[VOICE] = None
        self.assertEqual(self.shelf.do("start", VOICE)[0], 200)
        self.assertEqual(self.row(VOICE)["status"], "loading")
        self.t = 4
        self.assertEqual(self.row(VOICE)["status"], "running")
        self.assertEqual(self.shelf.do("start", "Pretend/Music")[0], 200)
        self.assertEqual(self.shelf.do("start", "Pretend/Pictures")[0], 503)  # 47 + 7 + 40 + 23
        self.assertEqual(self.shelf.do("stop", "Pretend/Model-1")[0], 200)
        self.assertEqual(self.shelf.do("start", "Pretend/Pictures")[0], 200)

    def test_the_music_model_the_app_looks_for_is_on_the_shelf(self):
        row = self.row(MUSIC)
        self.assertEqual((row["status"], row["npu_usage"], row["type"]), ("downloaded", 40, "Music Generation"))
        self.assertFalse(self.shelf.plays(MUSIC))
        self.assertEqual(self.shelf.do("start", MUSIC)[0], 200)
        self.assertFalse(self.shelf.plays(MUSIC))  # loading
        self.t = 4
        self.assertTrue(self.shelf.plays(MUSIC))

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
