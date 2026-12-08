import base64
import json
import os
import stat
import threading
import time
import unittest

import harness
import support  # noqa: F401
from harness import ACE_KEY, SING_KEY
from tiinygate import jobs as jobsmod, songs, standin
from tiinygate.jobs import Busy, JobError, Jobs, Result

MELODY = b"RIFF\x24\x00\x00\x00WAVEfmt the creature's own tune"
OWNER, OTHER = "a" * 64, "b" * 64


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def wait_until(what, timeout=5):
    end = time.time() + timeout
    while not what() and time.time() < end:
        time.sleep(0.01)
    return what()


class Queueing(unittest.TestCase):
    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = os.path.join(self.tmp.name, "jobs")
        self.clock = Clock()
        self.jobs = Jobs(self.root, now=self.clock)

    def quick(self, text="ok"):
        return lambda report: Result(text=text)

    def test_one_job_of_a_kind_at_a_time(self):
        release = threading.Event()
        order = []

        def slow(report):
            order.append("first")
            release.wait(5)
            return Result(text="one")

        def second(report):
            order.append("second")
            return Result(text="two")

        self.addCleanup(release.set)
        a = self.jobs.start("song", slow, OWNER)
        b = self.jobs.start("song", second, OWNER)
        other = self.jobs.start("command", self.quick("c"), OWNER)  # another kind is not held up
        self.assertTrue(wait_until(lambda: self.jobs.get(other, OWNER)["state"] == "done"))
        self.assertEqual(self.jobs.get(a, OWNER)["state"], "making")
        self.assertEqual(self.jobs.get(b, OWNER)["state"], "queued")
        time.sleep(0.1)
        self.assertEqual(order, ["first"])
        release.set()
        self.assertTrue(wait_until(lambda: self.jobs.get(b, OWNER)["state"] == "done"))
        self.assertEqual(order, ["first", "second"])
        self.assertEqual(self.jobs.get(b, OWNER)["text"], "two")

    def test_the_waiting_line_is_bounded(self):
        release = threading.Event()
        self.addCleanup(release.set)
        jobs = Jobs(self.root, now=self.clock, max_waiting=2)
        jobs.start("song", lambda r: (release.wait(5), Result())[1], OWNER)
        jobs.start("song", self.quick(), OWNER)
        jobs.start("song", self.quick(), OWNER)
        with self.assertRaises(Busy):
            jobs.start("song", self.quick(), OWNER)
        jobs.start("other", self.quick(), OWNER)  # the line is per kind

    def test_what_a_job_shows(self):
        def work(report):
            report(progress=0.5, by="Alpha")
            return Result(text="words", mime="text/plain", by="Beta")

        job = self.jobs.start("song", work, OWNER)
        self.assertTrue(wait_until(lambda: self.jobs.get(job, OWNER)["state"] == "done"))
        got = self.jobs.get(job, OWNER)
        self.assertEqual(set(got), {"id", "kind", "state", "progress", "by", "text", "mime", "error"})
        self.assertEqual((got["id"], got["kind"], got["by"], got["text"], got["mime"], got["error"], got["progress"]),
                         (job, "song", "Beta", "words", "text/plain", None, 1.0))

    def test_progress_and_by_are_shown_while_making(self):
        seen, go = threading.Event(), threading.Event()
        self.addCleanup(go.set)

        def work(report):
            report(progress=0.25, by="Alpha")
            seen.set()
            go.wait(5)
            return Result()

        job = self.jobs.start("song", work, OWNER)
        self.assertTrue(seen.wait(5))
        got = self.jobs.get(job, OWNER)
        self.assertEqual((got["state"], got["progress"], got["by"]), ("making", 0.25, "Alpha"))

    def test_another_phone_cannot_see_a_job(self):
        job = self.jobs.start("song", self.quick(), OWNER)
        self.assertTrue(wait_until(lambda: self.jobs.get(job, OWNER)["state"] == "done"))
        self.assertIsNone(self.jobs.get(job, OTHER))
        self.assertIsNone(self.jobs.file(job, OTHER))
        self.assertIsNone(self.jobs.get("no-such-job", OWNER))

    def test_a_failing_job_says_so_without_leaking_what_went_wrong(self):
        def boom(report):
            raise RuntimeError("secret-key-sk-123 in a traceback")

        def polite(report):
            raise JobError("no mind could make it")

        a, b = self.jobs.start("a", boom, OWNER), self.jobs.start("b", polite, OWNER)
        self.assertTrue(wait_until(lambda: self.jobs.get(a, OWNER)["state"] == "failed"))
        self.assertTrue(wait_until(lambda: self.jobs.get(b, OWNER)["state"] == "failed"))
        self.assertNotIn("secret", json.dumps(self.jobs.get(a, OWNER)))
        self.assertEqual(self.jobs.get(b, OWNER)["error"], "no mind could make it")

    def test_a_file_is_kept_privately_and_never_named_by_a_phone(self):
        def work(report):
            path = report.new_file(".wav")
            with open(path, "wb") as f:
                f.write(b"audio")
            return Result(path=path, mime="audio/wav")

        job = self.jobs.start("song", work, OWNER)
        self.assertTrue(wait_until(lambda: self.jobs.get(job, OWNER)["state"] == "done"))
        path, mime = self.jobs.file(job, OWNER)
        with open(path, "rb") as f:
            self.assertEqual((f.read(), mime), (b"audio", "audio/wav"))
        self.assertEqual(os.path.dirname(os.path.dirname(path)), os.path.abspath(self.root))
        self.assertEqual(stat.S_IMODE(os.stat(self.root).st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(os.stat(os.path.dirname(path)).st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)

    def test_a_file_outside_the_jobs_folder_is_refused(self):
        outside = os.path.join(self.tmp.name, "elsewhere.wav")
        with open(outside, "wb") as f:
            f.write(b"x")
        job = self.jobs.start("song", lambda r: Result(path=outside, mime="audio/wav"), OWNER)
        self.assertTrue(wait_until(lambda: self.jobs.get(job, OWNER)["state"] == "failed"))
        self.assertIsNone(self.jobs.file(job, OWNER))

    def test_finished_file_deleted_after_six_hours(self):
        def work(report):
            path = report.new_file(".wav")
            with open(path, "wb") as f:
                f.write(b"audio")
            return Result(path=path, mime="audio/wav")

        job = self.jobs.start("song", work, OWNER)
        self.assertTrue(wait_until(lambda: self.jobs.get(job, OWNER)["state"] == "done"))
        path = self.jobs.file(job, OWNER)[0]
        self.clock.t += 6 * 3600 - 1
        self.assertIsNotNone(self.jobs.get(job, OWNER))
        self.assertTrue(os.path.exists(path))
        self.clock.t += 2
        self.jobs.sweep()
        self.assertFalse(os.path.exists(path))
        self.assertFalse(os.path.exists(os.path.dirname(path)))
        self.assertIsNone(self.jobs.get(job, OWNER))

    def test_a_failed_job_goes_too(self):
        job = self.jobs.start("song", lambda r: (_ for _ in ()).throw(JobError("no")), OWNER)
        self.assertTrue(wait_until(lambda: self.jobs.get(job, OWNER)["state"] == "failed"))
        self.clock.t += 6 * 3600 + 1
        self.assertIsNone(self.jobs.get(job, OWNER))

    def test_leftovers_from_an_earlier_run_are_cleared(self):
        old = os.path.join(self.root, "0123456789abcdef0123456789abcdef")
        os.makedirs(old)
        with open(os.path.join(old, "x.wav"), "wb") as f:
            f.write(b"left over")
        keep = os.path.join(self.root, "notes.txt")  # not ours: left alone
        with open(keep, "w") as f:
            f.write("mine")
        Jobs(self.root, now=self.clock)
        self.assertFalse(os.path.exists(old))
        self.assertTrue(os.path.exists(keep))

    def test_old_finished_jobs_are_bounded(self):
        jobs = Jobs(self.root, now=self.clock, max_kept=3)
        ids = []
        for _ in range(5):
            ids.append(jobs.start("k%d" % len(ids), self.quick(), OWNER))
            self.assertTrue(wait_until(lambda: jobs.get(ids[-1], OWNER)["state"] == "done"))
            self.clock.t += 1
        self.assertIsNone(jobs.get(ids[0], OWNER))
        self.assertIsNotNone(jobs.get(ids[4], OWNER))


class Songs(harness.Home):
    def song(self, headers=None, **over):
        body = {"title": "Tune", "style": "gentle", "lyrics": "la la la", "seconds": 30,
                "melody_b64": base64.b64encode(MELODY).decode()}
        body.update(over)
        for k in [k for k, v in body.items() if v is None]:
            del body[k]
        return self.ask("POST", "/jobs/song", body, headers)

    def finish(self, status_headers_body, key=None):
        status, _, body = status_headers_body
        self.assertEqual(status, 202, body)
        job = json.loads(body)["id"]
        got = {}

        def done():
            got.update(json.loads(self.ask("GET", "/jobs/" + job, key=key)[2]))
            return got["state"] in ("done", "failed")

        self.assertTrue(self.wait_for(done, 10), got)
        return job, got

    def test_lyrics_are_required(self):
        for over in ({"lyrics": None}, {"lyrics": ""}, {"lyrics": "  \n "}, {"lyrics": 5}, {"lyrics": ["a"]}):
            self.assertEqual(self.song(**over)[0], 400, over)
        self.assertEqual(self.ask("POST", "/jobs/song", b"nope")[0], 400)
        self.assertEqual(self.tiiny.requests, [])

    def test_a_song_asks_for_what_is_valid(self):
        for over in ({"seconds": "ten"}, {"seconds": 5000}, {"melody_b64": "!!not base64"}, {"melody_b64": "aGk="},
                     {"sing": "text"}, {"title": 5}, {"style": ["x"]}):
            self.assertEqual(self.song(**over)[0], 400, over)

    def test_the_tiiny_makes_it_first_with_its_music_route(self):
        self.tiiny.music = b"RIFF-tiiny-song"
        job, got = self.finish(self.song())
        self.assertEqual((got["state"], got["by"], got["mime"]), ("done", "tiiny", "audio/wav"))
        status, h, body = self.ask("GET", "/jobs/%s/file" % job)
        self.assertEqual((status, body, h["content-type"]), (200, b"RIFF-tiiny-song", "audio/wav"))
        sent = [r for r in self.tiiny.requests if r[1] == "/v1/music/generate/wav"]
        self.assertEqual(len(sent), 1)
        req = json.loads(sent[0][3])
        self.assertEqual(req["model"], "ACE-Step/AceStep-XL-Turbo")
        self.assertEqual(req["config"]["lyrics"], "la la la")
        self.assertEqual(req["config"]["seconds_total"], 30)
        self.assertEqual(base64.b64decode(req["config"]["reference_audio_base64"]), MELODY)
        self.assertEqual(sent[0][2]["authorization"], "Bearer " + standin.KEY)
        self.assertEqual(self.ace.requests, [])

    def test_no_music_model_loaded_is_the_next_target_and_nothing_is_started(self):
        job, got = self.finish(self.song({"X-Allow": "world"}))  # the Tiiny answers 503: nothing loaded
        self.assertEqual((got["state"], got["by"]), ("done", "Ace"))
        paths = [r[1] for r in self.tiiny.requests]
        self.assertEqual(paths, ["/v1/music/generate/wav"])  # no start, download, stop or delete, ever

    def test_acestep_mind_is_sent_cover_mode(self):
        job, got = self.finish(self.song({"X-Allow": "world"}, lyrics="sing it\nsing it"))
        self.assertEqual((got["state"], got["by"], got["mime"]), ("done", "Ace", "audio/wav"))
        form = self.ace.forms[0]
        self.assertEqual(form["task_type"][1], b"cover")
        self.assertEqual(form["src_audio"][1], MELODY)
        self.assertEqual(form["lyrics"][1], b"sing it\nsing it")
        self.assertEqual(form["prompt"][1], b"gentle")
        self.assertEqual(form["audio_duration"][1], b"30")
        self.assertEqual(form["audio_format"][1], b"wav")  # ACE-Step answers mp3 unless asked (release_task_models.py:101)
        self.assertEqual(self.ace.requests[0][2]["authorization"], "Bearer " + ACE_KEY)
        self.assertEqual(self.ask("GET", "/jobs/%s/file" % job)[2], b"RIFF-ace-step-song")
        for r in self.ace.requests:  # the Tiiny's key never goes to another mind
            self.assertNotIn(standin.KEY, json.dumps(r[2]) + r[3].decode("latin-1"))

    def test_an_acestep_mind_that_answers_mp3_is_kept_as_mp3(self):
        self.ace.audio, self.ace.audio_type = b"ID3-mp3", "audio/mpeg"
        job, got = self.finish(self.song({"X-Allow": "world"}))
        self.assertEqual((got["state"], got["mime"]), ("done", "audio/mpeg"))
        path = self.jobs.file(job, self.jobs_owner())[0]
        self.assertTrue(path.endswith(".mp3"), path)

    def jobs_owner(self):
        return self.phones.check(self.key).key_hash

    def test_a_song_mind_with_a_malformed_key_is_a_failed_target_not_a_crash(self):
        self.minds[2].key = "bad\nkey-SECRET"  # Ace
        job, got = self.finish(self.song({"X-Allow": "world"}))
        self.assertEqual((got["state"], got["error"]), ("failed", "no mind could make the song"))
        self.assertNotIn("SECRET", json.dumps(got))

    def test_a_mind_that_leaves_home_needs_world(self):
        job, got = self.finish(self.song())  # default allow: home
        self.assertEqual(got["state"], "failed")
        self.assertEqual(self.ace.requests, [])
        job, got = self.finish(self.song({"X-Allow": "tiiny"}))
        self.assertEqual(got["state"], "failed")
        self.assertEqual(self.ace.requests, [])

    def test_a_singing_mind_is_first_when_sing_is_given_and_its_voice_passes_back_as_it_is(self):
        door = {"recipe": "a clear voice", "bpm": 90, "notes": [[60, 1]], "sung": [["la", 0]]}
        job, got = self.finish(self.song(sing=door))
        self.assertEqual((got["state"], got["by"], got["mime"]), ("done", "Voice", "audio/mp4"))
        self.assertEqual(self.ask("GET", "/jobs/%s/file" % job)[2], b"m4a-pretend-voice")
        make = [r for r in self.voice.requests if r[1] == "/v1/sing/make"][0]
        self.assertEqual(json.loads(make[3]), door)
        self.assertEqual(make[2]["authorization"], "Bearer " + SING_KEY)
        self.assertTrue(self.voice.deleted)
        self.assertEqual(self.tiiny.requests, [])
        self.assertEqual(self.ace.requests, [])

    def test_no_sing_means_the_singing_door_is_left_alone(self):
        self.tiiny.music = b"RIFF-tiiny-song"
        self.finish(self.song())
        self.assertEqual(self.voice.requests, [])

    def test_a_singing_door_that_fails_goes_on_to_the_tiiny(self):
        self.voice.fail = True
        self.tiiny.music = b"RIFF-tiiny-song"
        job, got = self.finish(self.song(sing={"recipe": "r", "bpm": 90, "notes": [[60, 1]], "sung": [["la", 0]]}))
        self.assertEqual((got["state"], got["by"]), ("done", "tiiny"))

    SING = {"recipe": "r", "bpm": 90, "notes": [[60, 1]], "sung": [["la", 0]]}

    def test_an_acestep_mind_that_stumbles_for_a_moment_does_not_lose_the_song(self):
        self.ace.polls_needed = 2
        self.ace.stumbles = [("/query_result", 0), ("/query_result", 502), ("/query_result", 200), ("/v1/audio", 503)]
        job, got = self.finish(self.song({"X-Allow": "world"}))
        self.assertEqual((got["state"], got["by"]), ("done", "Ace"))
        self.assertEqual(self.ace.stumbles, [])
        self.assertEqual(len(self.ace.forms), 1)  # asked for once
        self.assertEqual(self.ask("GET", "/jobs/%s/file" % job)[2], b"RIFF-ace-step-song")

    def test_a_singing_door_that_stumbles_for_a_moment_does_not_lose_the_song(self):
        self.voice.polls_needed = 2
        self.voice.stumbles = [("/v1/sing/job", 0), ("/v1/sing/job", 500), ("/v1/sing/job", 200), ("/v1/sing/file", 0)]
        job, got = self.finish(self.song(sing=self.SING))
        self.assertEqual((got["state"], got["by"], got["text"]), ("done", "Voice", "voice"))
        self.assertEqual(self.voice.stumbles, [])
        self.assertTrue(self.voice.deleted)
        self.assertEqual(len([r for r in self.voice.requests if r[1] == "/v1/sing/make"]), 1)

    def test_a_mind_that_stays_away_is_given_up(self):
        self.tiiny.music = b"RIFF-tiiny-song"
        self.voice.stumbles = [("/v1/sing/job", 0)] * 500
        job, got = self.finish(self.song(sing=self.SING))
        self.assertEqual((got["state"], got["by"], got["text"]), ("done", "tiiny", "song"))
        self.assertEqual(500 - len(self.voice.stumbles), songs.STUMBLES)

    def test_a_mind_that_has_forgotten_the_song_is_given_up_at_once(self):
        self.tiiny.music = b"RIFF-tiiny-song"
        self.voice.stumbles = [("/v1/sing/job", 404)] * 2
        job, got = self.finish(self.song(sing=self.SING))
        self.assertEqual((got["by"], len(self.voice.stumbles)), ("tiiny", 1))

    def test_another_phone_cannot_see_a_song(self):
        self.tiiny.music = b"RIFF-tiiny-song"
        job, got = self.finish(self.song())
        self.assertEqual(self.ask("GET", "/jobs/" + job, key=self.other_key)[0], 404)
        self.assertEqual(self.ask("GET", "/jobs/%s/file" % job, key=self.other_key)[0], 404)
        self.assertEqual(self.ask("GET", "/jobs/nope")[0], 404)
        self.assertEqual(self.ask("GET", "/jobs/%s/file" % job)[0], 200)

    def test_a_song_not_yet_made_has_no_file(self):
        self.tiiny.music = b"RIFF-tiiny-song"
        self.ace.polls_needed = 10 ** 9
        job = json.loads(self.song({"X-Allow": "tiiny"})[2])["id"]
        self.assertEqual(self.ask("GET", "/jobs/%s/file" % job)[0], 409)

    def test_too_many_waiting_is_429(self):
        release = threading.Event()
        self.addCleanup(release.set)
        self.jobs.max_waiting = 1
        self.tiiny.gates = {}
        self.tiiny.music = b"RIFF"
        original = songs.make
        songs.make = lambda *a, **k: (release.wait(5), jobsmod.Result())[1]
        self.addCleanup(setattr, songs, "make", original)
        codes = [self.song()[0] for _ in range(4)]
        self.assertEqual(codes, [202, 202, 429, 429])

    def test_the_log_holds_no_words_or_keys_for_a_song(self):
        self.tiiny.music = b"RIFF-tiiny-song"
        self.finish(self.song(lyrics="purple-zebra-secret-words"))
        text = "\n".join(self.logged(2))
        for secret in ("purple-zebra-secret-words", self.key, standin.KEY, base64.b64encode(MELODY).decode()):
            self.assertNotIn(secret, text)


if __name__ == "__main__":
    unittest.main()
