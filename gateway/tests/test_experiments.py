"""Experiments: skills on this computer, singing, and videos made by the Tiiny. Off for a phone until it is told otherwise."""
import contextlib
import json
import os
import socket
import sys
import threading
import time
import unittest

import support  # noqa: F401
from commands_home import CommandsHome, wait_until
from tiinygate import cli, standin
from tiinygate.jobs import Jobs, Result

START = "import json, sys; told = json.load(sys.stdin); print('work-7')"
DONE = "open('film.mp4', 'wb').write(b'pretend film'); print('Here it is.'); print('FILE: film.mp4')"
ON = {"X-Experiments": "on"}


class Experiments(CommandsHome):
    def setUp(self):
        super().setUp()
        self.skill_mod = sys.modules["tiinygate.actions.skill"]
        for name, quick in (("LOOK_S", 0.02), ("START_S", 10), ("CHECK_S", 10)):
            self.addCleanup(setattr, self.skill_mod, name, getattr(self.skill_mod, name))
            setattr(self.skill_mod, name, quick)

    def skill(self, name="film", start=START, check=DONE):
        folder = os.path.join(self.home, "skills", name)
        os.makedirs(folder, exist_ok=True)
        for stem, code in (("start", start), ("check", check)):
            if code is not None:
                with open(os.path.join(folder, stem + ".py"), "w", encoding="utf-8") as f:
                    f.write(code)
        return folder

    def ask(self, method, path, body=None, key=None, headers=ON):
        status, _, data = self.raw(self.gate_port, method, path, body, dict(headers, Authorization="Bearer " + (key or self.owner)))
        return status, json.loads(data)

    def begin(self, command, text="go", key=None, headers=ON):
        return self.ask("POST", "/commands/%s/run" % command["id"], {"text": text, "daemon": "Pip"}, key, headers)

    def go(self, command, text="go", timeout=15):
        status, job = self.begin(command, text)
        self.assertEqual(status, 202, job)
        self.assertTrue(wait_until(lambda: self.ask("GET", "/jobs/" + job["id"])[1]["state"] in ("done", "failed"), timeout))
        return self.ask("GET", "/jobs/" + job["id"])[1]

    def make(self, **how):
        self.skill(**how)
        return self.add(action="skill", fields={"skill": how.get("name", "film")})


class Off(Experiments):
    def test_absent_until_the_phone_turns_them_on(self):
        mark = os.path.join(self.tmp.name, "ran")
        c = self.make(start="open(%r, 'w')" % mark)
        for headers in ({}, {"X-Experiments": "off"}, {"X-Experiments": ""}):
            self.assertEqual(self.ask("GET", "/commands", headers=headers), (200, {"commands": []}))
            self.assertEqual(self.begin(c, headers=headers), (404, {"error": "no such command"}))
        self.assertFalse(os.path.exists(mark))
        self.assertEqual([x["id"] for x in self.ask("GET", "/commands")[1]["commands"]], [c["id"]])

    def test_every_new_kind_is_one_and_the_old_are_not(self):
        self.assertEqual({a["name"]: a["experimental"] for a in self.state()["actions"]},
                         {"open_app": False, "script": False, "web": False, "skill": True, "sing": True, "video": True})

    def test_the_owners_page_may_refuse(self):
        c = self.make()
        self.assertTrue(self.state()["experiments"])
        self.assertEqual(self.on_page("POST", "/api/experiments", {"on": "no"})[0], 400)
        self.assertEqual(self.on_page("POST", "/api/experiments", {"on": False})[0], 200)
        self.assertFalse(self.state()["experiments"])
        self.assertEqual(self.ask("GET", "/commands")[1], {"commands": []})
        self.assertEqual(self.begin(c)[0], 404)
        self.add("other", action="open_app", fields={"what": "X"})  # a change to the commands forgets nothing
        self.assertFalse(self.state()["experiments"])
        self.assertEqual(len(self.ask("GET", "/commands")[1]["commands"]), 1)
        self.on_page("POST", "/api/experiments", {"on": True})
        self.assertEqual(self.go(c)["state"], "done")

    def test_refused_while_it_waits_it_does_not_start(self):
        go, held = threading.Event(), threading.Event()
        self.addCleanup(go.set)
        self.jobs.start("skill", lambda r: (held.set(), go.wait(10), Result())[2], "f" * 64)
        self.assertTrue(held.wait(5))
        mark = os.path.join(self.tmp.name, "ran")
        c = self.make(start="open(%r, 'w')" % mark)
        job = self.begin(c)[1]
        self.assertEqual(job["state"], "queued")
        self.on_page("POST", "/api/experiments", {"on": False})
        go.set()
        self.assertTrue(wait_until(lambda: self.ask("GET", "/jobs/" + job["id"])[1]["state"] == "failed"))
        self.assertFalse(os.path.exists(mark))

    def test_the_owners_alone_unless_changed(self):
        c = self.make()
        self.assertEqual((c["who"], c["confirm"]), ("owner", True))
        self.assertEqual(self.ask("GET", "/commands", key=self.chat)[1], {"commands": []})
        self.assertEqual(self.begin(c, key=self.chat)[0], 403)


class Skills(Experiments):
    def test_starts_checks_until_done_and_sends_the_file(self):
        c = self.make(check="""import os
n = len(os.listdir('.'))
if n < 3:
    open('look%d' % n, 'w').close()
    print('some noise')
    print('GOING %d' % (n * 30))
else:
    open('film.mp4', 'wb').write(b'pretend film'); print('Here it is.'); print('FILE: film.mp4')
""")
        seen = []
        status, job = self.begin(c)
        self.assertEqual(status, 202)
        while job["state"] not in ("done", "failed"):
            job = self.ask("GET", "/jobs/" + job["id"])[1]
            seen.append(job["progress"])
            time.sleep(0.01)
        self.assertEqual((job["state"], job["text"], job["mime"], job["error"]), ("done", "Here it is.", "video/mp4", None))
        self.assertIn(0.3, seen)
        self.assertIn(0.6, seen)
        self.assertEqual(self.job_file(job), (200, "video/mp4", b"pretend film"))

    def test_both_are_given_the_words_as_data_and_the_check_what_start_said(self):
        log = os.path.join(self.tmp.name, "told")
        write = "import json, sys; told = json.load(sys.stdin); open(%r, 'a').write(json.dumps([sys.argv[1:], told]) + '\\n')\n" % log
        mark = os.path.join(self.tmp.name, "X")
        c = self.make(start=write + "print(' work-7 ')", check=write + "print('DONE')")
        words = '"; touch %s; $(touch %s) `touch %s` --x' % (mark, mark, mark)
        self.assertEqual(self.go(c, "go " + words)["text"], "Done.")
        told = {"text": "go " + words, "daemon": "Pip"}
        with open(log) as f:
            start, check = [json.loads(x) for x in f]
        self.assertEqual((start[0], check[0]), ([], []))
        self.assertEqual({k: start[1][k] for k in told}, told)
        self.assertEqual(check[1], dict(start[1], started="work-7"))
        self.assertFalse(os.path.exists(mark))

    def test_no_key_or_setting_of_the_gateways_reaches_it(self):
        os.environ["SOME_COMPLETION_WEBHOOK_URL"] = "http://127.0.0.1:9/"
        self.addCleanup(os.environ.pop, "SOME_COMPLETION_WEBHOOK_URL")
        c = self.make(start="import os; print('SOME_COMPLETION_WEBHOOK_URL' in os.environ)", check="import json, sys; print(json.load(sys.stdin)['started']); print('DONE')")
        self.assertEqual(self.go(c)["text"], "False")

    def failed(self, why, **how):
        job = self.go(self.make(**how))
        self.assertEqual(job["state"], "failed")
        self.assertIn(why, job["error"])
        self.assertEqual(self.job_file(job)[0], 404)

    def counting(self, code):
        path = os.path.join(self.tmp.name, "count")
        return path, "open(%r, 'a').write('x')\n" % path + code

    def test_one_that_dies_is_a_failed_job_with_no_retry(self):
        for code in ("raise SystemExit(3)", "print('FAILED')"):
            path, check = self.counting(code)
            self.failed("the skill", check=check)
            time.sleep(0.1)
            with open(path) as f:
                self.assertEqual(f.read(), "x")
            os.unlink(path)

    def test_one_that_does_not_start_is_never_checked(self):
        path, check = self.counting(DONE)
        starts = os.path.join(self.tmp.name, "starts")
        start = "open(%r, 'a').write('x'); raise SystemExit(1)" % starts
        self.failed("the skill", start=start, check=check)
        self.assertFalse(os.path.exists(path))
        with open(starts) as f:
            self.assertEqual(f.read(), "x")

    def test_one_that_hangs_is_stopped(self):
        self.skill_mod.START_S = self.skill_mod.CHECK_S = 0.5
        self.failed("too long", start="import time; time.sleep(30)")
        self.skill_mod.START_S = 10
        self.failed("too long", check="import time; time.sleep(30)")

    def test_one_never_done_is_given_up(self):
        self.skill_mod.WHOLE_S, was = 0.6, self.skill_mod.WHOLE_S
        self.addCleanup(setattr, self.skill_mod, "WHOLE_S", was)
        self.assertEqual(was, 3600)
        self.failed("too long", check="print('GOING')")

    def test_one_that_says_nothing_sensible_is_a_failure(self):
        for said in ("", "hello", "GOING nowhere", "going 5", "DONE."):
            self.failed("did not say", check="print(%r)" % said)

    def test_the_file_must_be_there_its_own_and_one_the_app_can_show(self):
        secret = os.path.join(self.tmp.name, "secret.mp4")
        with open(secret, "w") as f:
            f.write("private")
        for code in ("print('FILE: film.mp4')", "print('FILE: ../film.mp4')", "print('FILE: ' + %r)" % secret, "print('FILE:')",
                     "import os; os.symlink(%r, 'film.mp4'); print('FILE: film.mp4')" % secret,
                     "import os; os.symlink(%r, 'sub'); print('FILE: sub/secret.mp4')" % self.tmp.name,
                     "import os; os.mkdir('film.mp4'); print('FILE: film.mp4')",
                     "open('a.sh', 'w').write('x'); print('FILE: a.sh')", "open('a.mp4', 'w'); print('FILE: a.mp4')"):
            self.failed("file", check=code)
        script = sys.modules["tiinygate.actions.script"]
        was, script.MAX_FILE = script.MAX_FILE, 5
        self.addCleanup(setattr, script, "MAX_FILE", was)
        self.failed("too big", check=DONE)

    def test_only_those_in_the_skills_folder(self):
        self.skill("good")
        self.skill("half", check=None)
        os.makedirs(os.path.join(self.home, "skills", "empty"))
        outside = os.path.join(self.tmp.name, "outside")
        os.rename(self.skill("gone"), outside)
        os.symlink(outside, os.path.join(self.home, "skills", "linked"))
        inner = self.skill("inner", start=None)
        os.symlink(os.path.join(outside, "start.py"), os.path.join(inner, "start.py"))
        field = next(a for a in self.state()["actions"] if a["name"] == "skill")["fields"][0]
        self.assertEqual(field["choices"], ["good"])
        for name in ("half", "linked", "inner", "../outside", "..", "", "good/../good"):
            status, _ = self.on_page("POST", "/api/save", {"name": "n", "rules": [{"test": "is", "words": "go"}], "action": "skill", "fields": {"skill": name}})
            self.assertEqual(status, 400, name)
        from tiinygate.commands import Command, Rule
        self.store.save(Command("x", "x", [Rule("starts", "go")], "skill", fields={"skill": "../outside"}))
        self.assertIn("isn't in the skills folder", self.go({"id": "x"})["error"])

    def test_the_folder_of_skills_is_not_itself_a_link(self):
        os.rename(os.path.dirname(self.skill("good")), os.path.join(self.tmp.name, "elsewhere"))
        os.symlink(os.path.join(self.tmp.name, "elsewhere"), os.path.join(self.home, "skills"))
        self.assertEqual(next(a for a in self.state()["actions"] if a["name"] == "skill")["fields"][0]["choices"], [])

    def test_other_commands_go_on_meanwhile(self):
        c = self.make(check="import os; print('DONE' if os.path.exists(%r) else 'GOING')" % os.path.join(self.tmp.name, "let"))
        job = self.begin(c)[1]
        self.script("hello.py", "print('hello')")
        self.assertEqual(self.run_command(self.add("hi", fields={"script": "hello.py"}), "hi")["text"], "hello")
        self.assertEqual(self.ask("GET", "/jobs/" + job["id"])[1]["state"], "making")
        open(os.path.join(self.tmp.name, "let"), "w").close()
        self.assertTrue(wait_until(lambda: self.ask("GET", "/jobs/" + job["id"])[1]["state"] == "done"))

    def test_work_left_in_the_background_goes_on_after_start(self):
        if os.name == "nt":
            self.skipTest("POSIX")
        c = self.make(start="import subprocess, sys; subprocess.Popen([sys.executable, '-c', \"import time; time.sleep(.3); open('film.mp4', 'w').write('x')\"], start_new_session=True)",
                      check="import os; print('FILE: film.mp4' if os.path.exists('film.mp4') and os.path.getsize('film.mp4') else 'GOING')")
        self.assertEqual(self.go(c)["state"], "done")

    def test_a_gateway_that_is_stopping_follows_no_more(self):
        c = self.make(check="print('GOING')")
        job = self.begin(c)[1]
        script = sys.modules["tiinygate.actions.script"]
        self.addCleanup(script._stopping.clear)
        script._end_all()
        self.assertTrue(wait_until(lambda: self.ask("GET", "/jobs/" + job["id"])[1]["state"] == "failed"))
        self.assertIn("stopping", self.ask("GET", "/jobs/" + job["id"])[1]["error"])


class Stopping(unittest.TestCase):
    def test_the_gateway_says_what_it_no_longer_follows(self):
        import tempfile
        from tiinygate.config import Config
        from tiinygate.phones import Phones
        go = threading.Event()
        self.addCleanup(go.set)
        for going, want in ((0, False), (2, True)):
            with tempfile.TemporaryDirectory() as tmp:
                jobs, out, ctx = Jobs(os.path.join(tmp, "jobs")), [], cli.Context(env={})
                for _ in range(going):
                    jobs.start("skill", lambda r: (go.wait(10), Result())[1], "f" * 64)
                ctx.out, ctx.log = out.append, lambda line: None
                ctx.serving = lambda gate: threading.Thread(target=gate.shutdown).start()
                cfg = Config(tiiny_url="http://127.0.0.1:9", tiiny_key="k", port=0)
                cli.run_gateway(cfg, Phones(os.path.join(tmp, "phones.json")), jobs, ctx, [])
                self.assertEqual(any("no longer follow" in x for x in out), want, out)

    def test_what_was_made_goes_with_it_however_it_stops_but_never_another_gateways(self):
        import tempfile
        from tiinygate.config import Config
        from tiinygate.phones import Phones

        def stop(gate):
            threading.Thread(target=gate.shutdown).start()

        def wrong(gate):
            raise RuntimeError("something unforeseen")

        for serving, error in ((stop, None), (wrong, RuntimeError)):
            with tempfile.TemporaryDirectory() as tmp, socket.socket() as other:
                jobs, ctx = Jobs(os.path.join(tmp, "jobs")), cli.Context(env={})
                ctx.out = ctx.log = lambda line: None
                ctx.serving = serving

                def run(port):
                    cli.run_gateway(Config(tiiny_url="http://127.0.0.1:9", tiiny_key="k", port=port),
                                    Phones(os.path.join(tmp, "phones.json")), jobs, ctx, [])

                def make(report):
                    return Result(path=report.new_file(".wav"), mime="audio/wav")
                ident = jobs.start("song", make, "f" * 64)
                self.assertTrue(wait_until(lambda: jobs.state_of(ident, "f" * 64) == "done"))
                other.bind(("127.0.0.1", 0))
                other.listen()
                with self.assertRaises(cli.Fail):
                    run(other.getsockname()[1])
                self.assertEqual(os.listdir(jobs.root), [ident])
                with self.assertRaises(error) if error else contextlib.nullcontext():
                    run(0)
                self.assertEqual(os.listdir(jobs.root), [])


class Sing(Experiments):
    def test_the_phone_is_told_to_sing_and_the_gateway_itself_does_not(self):
        c = self.add("serenade", action="sing")
        row = self.ask("GET", "/commands")[1]["commands"][0]
        self.assertEqual((row["id"], row["does"]), (c["id"], "song"))
        job = self.go(c, "serenade me")  # from an app too old to know
        self.assertEqual(job["state"], "failed")
        self.assertIn("update", job["error"])


class Video(Experiments):
    def setUp(self):
        super().setUp()
        self.tiiny = standin.start()
        self.addCleanup(self.tiiny.stop)
        self.gate.config.tiiny_url, self.gate.config.tiiny_key = self.tiiny.url, standin.KEY
        self.mod = sys.modules["tiinygate.actions.video"]
        self.addCleanup(setattr, self.mod, "POLL_S", self.mod.POLL_S)
        self.mod.POLL_S = 0.02
        self.tiiny.video = standin.FILM
        self.c = self.add("film", action="video")

    def made(self):
        return [r for r in self.tiiny.requests if r[0] == "POST"]

    def failed(self, why):
        job = self.go(self.c, "film a cat")
        self.assertEqual(job["state"], "failed")
        self.assertIn(why, job["error"])

    def test_asks_polls_and_fetches(self):
        self.tiiny.video_looks = 3
        job = self.go(self.c, "film a cat; $(rm x)")
        self.assertEqual((job["state"], job["mime"], job["by"], job["error"]), ("done", "video/mp4", "tiiny", None))
        self.assertEqual(self.job_file(job), (200, "video/mp4", standin.FILM))
        (_, path, _, body), = self.made()
        self.assertEqual(path, "/v1/videos")
        sent = json.loads(body)
        self.assertEqual((sent["model"], sent["prompt"]), (standin.VIDEO, "a cat; $(rm x)"))
        self.assertEqual(len(self.tiiny.seen("/v1/videos/video-1")), 3)
        self.assertEqual([r for r in self.tiiny.requests if r[0] == "DELETE"], [])

    def test_with_none_loaded_says_so_and_loads_nothing(self):
        self.tiiny.video = None
        self.failed("no video model is loaded")
        self.assertEqual(self.made(), [])
        self.tiiny.video, self.tiiny.video_503 = standin.FILM, True  # unloaded as it was asked
        self.failed("no video model is loaded")
        self.assertEqual([r[1] for r in self.made()], ["/v1/videos"])

    def test_a_model_on_the_shelf_is_not_loaded(self):
        shelf = self.tiiny.shelf = standin.Shelf()
        ident = next(m["id"] for m in shelf.known.values() if m["type"] == "Text-to-Video")
        shelf.here[ident] = None
        self.failed("no video model is loaded")
        self.assertIsNone(shelf.here[ident])
        self.assertEqual(self.made(), [])

    def test_words_are_needed(self):
        job = self.go(self.c, "film")
        self.assertIn("what", job["error"])
        self.assertEqual(self.made(), [])

    def test_one_that_fails_is_asked_for_once(self):
        self.tiiny.video_state = "failed"
        self.failed("could not make")
        self.assertEqual(len(self.made()), 1)

    def test_gone_before_it_was_fetched(self):
        self.tiiny.video_content = 404
        self.failed("gone")
        self.tiiny.video_content = None
        self.tiiny.video_state = "expired"
        self.failed("gone")

    def test_a_bad_moment_does_not_lose_it(self):
        self.tiiny.video_stumbles = [500, 503]
        self.assertEqual(self.go(self.c, "film a cat")["state"], "done")
        self.assertEqual(len(self.made()), 1)

    def test_what_comes_must_be_a_film(self):
        self.tiiny.video = b"<html>hello</html>"
        self.failed("not a video")

    def test_an_odd_id_goes_nowhere(self):
        for odd in ("../../api/v1/sys/reboot", "", 5, "a?b"):
            self.tiiny.video_id = odd
            self.failed("could not be read")
        self.assertFalse(any("reboot" in r[1] for r in self.tiiny.requests))

    def test_never_done(self):
        self.addCleanup(setattr, self.mod, "WHOLE_S", self.mod.WHOLE_S)
        self.mod.WHOLE_S = 0.2
        self.tiiny.video_looks = 10 ** 6
        self.failed("too long")

    def test_one_cut_short_is_fetched_again(self):
        self.tiiny.video_cuts = [(12,), (12, 0, True)]
        job = self.go(self.c, "film a cat")
        self.assertEqual((job["state"], job["error"]), ("done", None))
        self.assertEqual(self.job_file(job)[2], standin.FILM)
        self.assertEqual(len(self.tiiny.seen("/v1/videos/video-1/content")), 3)
        self.assertEqual(len(self.made()), 1)

    def test_one_that_drips_is_given_up_in_time(self):
        self.addCleanup(setattr, self.mod, "WHOLE_S", self.mod.WHOLE_S)
        self.mod.WHOLE_S = 0.6
        self.tiiny.video = standin.FILM + bytes(60)
        self.tiiny.video_cuts = [(12, 0.1)] * 3  # six seconds or more
        began = time.monotonic()
        self.failed("too long")
        self.assertLess(time.monotonic() - began, 3)

    def test_the_tiiny_away(self):
        self.gate.config.tiiny_url = "http://127.0.0.1:9"
        self.failed("did not answer")


if __name__ == "__main__":
    unittest.main()
