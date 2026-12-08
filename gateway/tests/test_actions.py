import json
import os
import signal
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import support  # noqa: F401
from commands_home import CommandsHome, wait_until
from tiinygate import actions

PNG = b"\x89PNG\r\n\x1a\nnot really"


def module_of(action):
    return sys.modules[type(action).__module__]


class Scripts(CommandsHome):
    def choices(self):
        return list(next(f for f in self.registry.actions["script"].fields if f.key == "script").choices)

    def test_script_gets_words_on_stdin_as_json_only(self):
        seen = os.path.join(self.tmp.name, "seen.json")
        self.script("see.py", "import json,os,sys\njson.dump({'argv': sys.argv[1:], 'env': dict(os.environ), "
                              "'in': sys.stdin.read()}, open(%r, 'w'))\n" % seen)
        c = self.add("go", fields={"script": "see.py"})
        x = os.path.join(self.tmp.name, "X")
        words = "go \"; touch %s; $(touch %s) `touch %s` zebra" % (x, x, x)
        self.assertEqual(self.run_command(c, words, "Pip; touch X")["state"], "done")
        with open(seen) as f:
            got = json.load(f)
        self.assertEqual(got["argv"], [])
        self.assertNotIn("zebra", json.dumps(got["env"]))
        self.assertNotIn("Pip", json.dumps(got["env"]))
        self.assertTrue(got["in"].isascii())
        told = json.loads(got["in"])
        self.assertEqual((told["text"], told["daemon"]), (words, "Pip; touch X"))
        self.assertEqual(set(told), {"text", "rest", "daemon"})
        self.assertFalse(os.path.exists(x))

    @unittest.skipIf(os.name == "nt", "a .sh script")
    def test_a_shell_script_is_safe_from_the_words_too(self):
        x = os.path.join(self.tmp.name, "X")
        self.script("say.sh", "words=$(cat)\necho \"got $words\"\n")  # not marked executable, and no first line: still runs
        c = self.add("go", fields={"script": "say.sh"})
        job = self.run_command(c, "go; touch %s; $(touch %s)" % (x, x))
        self.assertEqual(job["state"], "done")
        self.assertIn("touch", job["text"])
        self.assertFalse(os.path.exists(x))

    @unittest.skipIf(os.name == "nt", "needs an executable bit")
    def test_an_executable_runs_by_its_own_first_line(self):
        path = self.script("tool", "#!/bin/sh\necho mine\n")
        self.assertNotIn("tool", self.choices())
        os.chmod(path, 0o755)
        self.assertIn("tool", self.choices())
        self.assertEqual(self.run_command(self.add(fields={"script": "tool"}), "go")["text"], "mine")

    def test_the_environment_holds_no_key(self):
        self.script("env.py", "import os,json; print(json.dumps(dict(os.environ)))")
        c = self.add(fields={"script": "env.py"})
        with unittest.mock.patch.dict(os.environ, {"SOME_API_KEY": "key-in-the-environment", "TIINY_DAEMONS_HOME": "/somewhere"}):
            job = self.run_command(c, "go")
        self.assertNotIn("key-in-the-environment", job["text"])
        self.assertNotIn("TIINY_DAEMONS_HOME", job["text"])
        self.assertIn("PATH", job["text"])

    def test_script_outside_folder_refused(self):
        ran = os.path.join(self.tmp.name, "ran")
        outside = os.path.join(self.home, "outside.py")
        with open(outside, "w") as f:
            f.write("open(%r, 'w')" % ran)
        os.makedirs(os.path.join(self.scripts, "sub"))
        with open(os.path.join(self.scripts, "sub", "in.py"), "w") as f:
            f.write("open(%r, 'w')" % ran)
        bad = ["../outside.py", "..", ".", "", outside, "sub/in.py", "sub", "sub\\in.py", "absent.py", ".hidden.py", "./../outside.py"]
        self.script(".hidden.py", "open(%r, 'w')" % ran)
        if os.name != "nt":
            os.symlink(outside, os.path.join(self.scripts, "link.py"))
            bad.append("link.py")
        self.assertEqual(self.choices(), [])
        for name in bad:
            with self.subTest(name=name):
                status, got = self.on_page("POST", "/api/save", {"name": "n", "rules": [{"test": "is", "words": "go"}],
                                                                 "action": "script", "fields": {"script": name}})
                self.assertEqual(status, 400, got)
                # and again when it runs, for a file changed by hand
                from tiinygate.commands import Command, Rule
                self.store.save(Command(id="bad", name="n", rules=[Rule("is", "go")], action="script", fields={"script": name}))
                job = self.run_command({"id": "bad"}, "go")
                self.assertEqual(job["state"], "failed")
                self.assertIn("scripts folder", job["error"])
                self.store.remove("bad")
        self.assertFalse(os.path.exists(ran))

    def test_a_script_swapped_for_a_link_after_it_was_chosen_is_refused(self):
        if os.name == "nt":
            self.skipTest("links need rights on Windows")
        ran = os.path.join(self.tmp.name, "ran")
        c = self.add(fields={"script": os.path.basename(self.script("a.py", "print(1)"))})
        other = os.path.join(self.tmp.name, "other.py")
        with open(other, "w") as f:
            f.write("open(%r, 'w')" % ran)
        os.unlink(os.path.join(self.scripts, "a.py"))
        os.symlink(other, os.path.join(self.scripts, "a.py"))
        self.assertEqual(self.run_command(c, "go")["state"], "failed")
        self.assertFalse(os.path.exists(ran))

    @unittest.skipIf(os.name == "nt", "process groups")
    def test_script_killed_after_its_time(self):
        pids = os.path.join(self.tmp.name, "pids")
        # It will not go when asked nicely, and neither will the child it starts.
        self.script("slow.py", "import os, signal, subprocess, sys, time\n"
                    "signal.signal(signal.SIGTERM, signal.SIG_IGN)\n"
                    "kid = subprocess.Popen([sys.executable, '-c', 'import signal, time; "
                    "signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(60)'])\n"
                    "open(%r + '.tmp', 'w').write('%%d %%d' %% (os.getpid(), kid.pid))\n"
                    "os.rename(%r + '.tmp', %r)\ntime.sleep(60)\n" % (pids, pids, pids))
        c = self.add(fields={"script": "slow.py", "minutes": "0.03"})
        module = module_of(self.registry.actions["script"])
        with unittest.mock.patch.object(module, "GRACE_S", 0.2):
            job = self.run_command(c, "go")
        self.assertEqual(job["state"], "failed")
        self.assertIn("too long", job["error"])
        with open(pids) as f:
            both = [int(p) for p in f.read().split()]

        def alive(pid):
            try:
                os.kill(pid, 0)
                return True
            except ProcessLookupError:
                return False
        self.assertTrue(wait_until(lambda: not any(alive(p) for p in both)), both)

    def test_minutes_that_make_no_sense_start_nothing(self):
        from tiinygate.commands import Command, Rule
        ran = os.path.join(self.tmp.name, "ran")
        self.script("mark.py", "open(%r, 'w')" % ran)
        for minutes in ("soon", "0", "nan", "61"):  # put in commands.json by hand: the page refuses them
            self.store.save(Command(id="bad", name="n", rules=[Rule("is", "go")], action="script",
                                    fields={"script": "mark.py", "minutes": minutes}))
            job = self.run_command({"id": "bad"}, "go")
            self.assertEqual(job["state"], "failed")
            self.assertIn("minutes", job["error"])
            self.store.remove("bad")
        self.assertFalse(wait_until(lambda: os.path.exists(ran), 1))

    def test_nothing_starts_once_the_gateway_is_stopping(self):
        ran = os.path.join(self.tmp.name, "ran")
        self.script("mark.py", "open(%r, 'w')" % ran)
        module_of(self.registry.actions["script"])._end_all()
        self.assertEqual(self.run_command(self.add(fields={"script": "mark.py"}), "go")["state"], "failed")
        self.assertFalse(os.path.exists(ran))

    def test_five_minutes_unless_set(self):
        s = self.registry.actions["script"]
        self.assertEqual((s.limit_s({}), s.limit_s({"minutes": ""}), s.limit_s({"minutes": "2"})), (300, 300, 120))
        self.script("a.py", "")
        for bad in ("0", "-1", "nan", "inf", "soon", "61"):
            self.assertRaises(ValueError, s.check, {"script": "a.py", "minutes": bad})

    @unittest.skipIf(os.name == "nt", "leaves a child behind")
    def test_a_script_may_leave_something_running(self):
        self.script("leave.py", "import subprocess, sys\np = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])\nprint(p.pid)\n")
        t0 = time.time()
        job = self.run_command(self.add(fields={"script": "leave.py"}), "go")
        self.assertLess(time.time() - t0, 10)
        os.kill(int(job["text"]), signal.SIGKILL)  # it was still there

    def test_a_script_that_never_stops_talking_is_ended(self):
        self.script("chatty.py", "while True: print('x' * 1000)")
        job = self.run_command(self.add(fields={"script": "chatty.py"}), "go")
        self.assertEqual(job["state"], "failed")
        self.assertIn("too much", job["error"])

    def test_a_script_that_fails_says_so_without_its_words(self):
        self.script("bad.py", "import sys; print('zebra'); sys.exit(3)")
        job = self.run_command(self.add(fields={"script": "bad.py"}), "go")
        self.assertEqual(job["state"], "failed")
        self.assertIn("3", job["error"])
        self.assertNotIn("zebra", json.dumps(job))

    def test_a_file_comes_back(self):
        self.script("draw.py", "open('cat.png', 'wb').write(%r)\nprint('Here it is.')\nprint('FILE: cat.png')\n" % PNG)
        job = self.run_command(self.add(fields={"script": "draw.py"}), "go")
        self.assertEqual((job["state"], job["text"], job["mime"]), ("done", "Here it is.", "image/png"))
        self.assertEqual(self.job_file(job), (200, "image/png", PNG))

    def test_a_file_from_elsewhere_does_not(self):
        secret = os.path.join(self.home, "secret.png")
        with open(secret, "wb") as f:
            f.write(b"private")
        names = [secret, "../../../secret.png", "absent.png", "", "note.html", "sub/a.png"]
        if os.name != "nt":
            names.append("link.png")
        for name in names:
            with self.subTest(name=name):
                self.script("take.py", "import os\nopen('note.html','w').write('x')\nos.mkdir('sub')\nopen('sub/a.png','w').write('x')\n"
                            "hasattr(os, 'symlink') and os.name != 'nt' and os.symlink(%r, 'link.png')\nprint('FILE: ' + %r)\n" % (secret, name))
                job = self.run_command(self.add(fields={"script": "take.py"}), "go")
                self.assertEqual(job["state"], "failed")
                self.assertNotEqual(self.job_file(job)[0], 200)

    def test_on_windows_batch_files_are_refused(self):
        s = self.registry.actions["script"]
        for name in ("a.bat", "b.cmd", "c.ps1", "d.py", "e.exe", "f.txt"):
            os.chmod(self.script(name, ""), 0o755)
        with unittest.mock.patch.object(module_of(s), "WINDOWS", True):
            self.assertEqual(self.choices(), ["d.py", "e.exe"])


class Hook(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        s = self.server
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        s.seen.append((self.path, dict(self.headers.items()), body))
        status, headers, data = s.reply
        if s.slow:
            try:
                self.wfile.write(b"HTTP/1.1 200 OK\r\n" + (b"Content-Type: image/png\r\n\r\n" if s.slow == "body" else b""))
                while not s.stop.wait(0.05):  # a little every moment, for ever
                    self.wfile.write(b"X-More: 1\r\n")
            except OSError:
                pass
            self.close_connection = True
            return
        self.send_response(status)
        for k, v in headers.items():
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(data)
        except OSError:
            pass

    def do_GET(self):
        self.server.seen.append((self.path, {}, b"GET"))
        self.send_response(200)
        self.end_headers()


class Web(CommandsHome):
    def setUp(self):
        super().setUp()
        self.hook = self.hook_server()
        self.url = "http://127.0.0.1:%d/hook/secret-path?flow=1" % self.hook.server_address[1]
        self.module = module_of(self.registry.actions["web"])

    def hook_server(self):
        s = ThreadingHTTPServer(("127.0.0.1", 0), Hook)
        s.daemon_threads = True
        s.seen, s.reply, s.slow, s.stop = [], (200, {"Content-Type": "text/plain"}, b"hi"), False, threading.Event()
        self.addCleanup(s.stop.set)
        return self.start(s)

    def get(self, status=200, ctype="text/plain", data=b"", **headers):
        h = dict(headers)
        if ctype:
            h["Content-Type"] = ctype
        self.hook.reply = (status, h, data)
        return self.run_command(self.c, "go & dance")

    def test_words_go_in_the_body_and_never_the_address(self):
        c = self.add(action="web", fields={"address": self.url})
        job = self.run_command(c, "go zebra?x=1&y #2", "Pip")
        self.assertEqual((job["state"], job["text"]), ("done", "hi"))
        path, headers, body = self.hook.seen[0]
        self.assertEqual(path, "/hook/secret-path?flow=1")
        self.assertEqual(headers["Content-Type"], "application/json")
        self.assertEqual(json.loads(body), {"text": "go zebra?x=1&y #2", "rest": "zebra?x=1&y #2", "daemon": "Pip"})
        self.assertNotIn("zebra", json.dumps(headers))
        self.assertNotIn("Authorization", headers)

    def test_what_comes_back(self):
        self.c = self.add(action="web", fields={"address": self.url})
        for ctype, data, text in [
                ("text/plain; charset=utf-8", "caf\u00e9".encode(), "caf\u00e9"), ("text/plain; charset=latin-1", b"caf\xe9", "caf\u00e9"),
                ("text/plain; charset=no-such", b"x", "x"), ("text/plain; charset=base64", b"x", "x"),
                ("application/json", b'{"text": "a"}', "a"), ("application/json", b'{"message": "b"}', "b"),
                ("application/json", b'[{"output": "c"}]', "c"), ("application/json", b'"d"', "d"),
                ("application/json", b'{"other": 5}', "Done."), ("application/json", b"not json", "Done."),
                ("application/json", b"[" * 100000, "Done."),
                ("text/html", b"<p>x</p>", "Done."), (None, b"", "Done.")]:
            with self.subTest(ctype=ctype, data=data[:20]):
                job = self.get(ctype=ctype, data=data)
                self.assertEqual((job["state"], job["text"]), ("done", text))

    def test_a_picture_comes_back(self):
        self.c = self.add(action="web", fields={"address": self.url})
        for ctype in ("image/png", "audio/mpeg", "video/mp4"):
            job = self.get(ctype=ctype, data=PNG)
            self.assertEqual((job["state"], job["mime"]), ("done", ctype))
            self.assertEqual(self.job_file(job), (200, ctype, PNG))

    def test_other_kinds_of_file_do_not(self):
        self.c = self.add(action="web", fields={"address": self.url})
        for ctype in ("image/svg+xml", "application/octet-stream"):
            self.assertEqual(self.get(ctype=ctype, data=b"x")["state"], "failed")

    def test_a_redirect_is_not_followed(self):
        other = self.hook_server()
        c = self.add(action="web", fields={"address": self.url})
        for status in (301, 302, 303, 307, 308):
            self.hook.reply = (status, {"Location": "http://localhost:%d/elsewhere" % other.server_address[1]}, b"")
            job = self.run_command(c, "go")
            self.assertEqual(job["state"], "failed")
        self.assertEqual(other.seen, [])
        self.assertEqual(len(self.hook.seen), 5)

    def test_bounded_size_and_time(self):
        self.c = self.add(action="web", fields={"address": self.url})
        with unittest.mock.patch.object(self.module, "MAX_WORDS_BYTES", 100), unittest.mock.patch.object(self.module, "MAX_FILE_BYTES", 200):
            self.assertEqual(self.get(data=b"x" * 101)["state"], "failed")
            self.assertEqual(self.get(ctype="image/png", data=b"x" * 200)["state"], "done")
            job = self.get(ctype="image/png", data=b"x" * 201)
            self.assertEqual(job["state"], "failed")
            self.assertIn("too big", job["error"])
        for self.hook.slow in ("head", "body"):
            with unittest.mock.patch.object(self.module, "LIMIT_S", 0.5):
                t0 = time.time()
                job = self.get()
            self.assertEqual(job["state"], "failed")
            self.assertIn("too long", job["error"])
            self.assertLess(time.time() - t0, 5)

    def test_an_answer_cut_short_is_a_failure(self):
        self.c = self.add(action="web", fields={"address": self.url})
        self.assertEqual(self.get(ctype="image/png", data=b"half", **{"Content-Length": "8"})["state"], "failed")

    def test_failures_never_tell_the_address(self):
        self.c = self.add(action="web", fields={"address": self.url})
        for status in (401, 404, 500):
            job = self.get(status=status, data=b"private")
            self.assertEqual(job["state"], "failed")
            self.assertNotIn("secret-path", json.dumps(job))
            self.assertNotIn("private", json.dumps(job))
        c = self.add(action="web", fields={"address": "http://127.0.0.1:9/secret-path"})
        job = self.run_command(c, "go")
        self.assertIn("did not answer", job["error"])

    def test_only_web_addresses(self):
        check = self.registry.actions["web"].check
        for bad in ("ftp://a/b", "file:///etc/passwd", "javascript:x", "n8n.local/hook", "http://", "http://a b/", "http://a:99999/",
                    "http://me:pass@host/", "http://a/\r\nX: 1", "http://a/\u00e9", "http://a/" + "x" * 5000, "http://[::1/"):
            with self.subTest(bad=bad):
                self.assertRaises(ValueError, check, {"address": bad})
        self.assertEqual(check({"address": " http://192.168.1.5:5678/webhook/x "}), {"address": "http://192.168.1.5:5678/webhook/x"})
        check({"address": "https://example.com"})


class OpenApp(CommandsHome):
    def opened(self, platform, what, code=0):
        act = self.registry.actions["open_app"]
        ran = []
        with unittest.mock.patch.multiple(act, platform=platform, start=lambda argv, wait: ran.append((argv, wait)) or code,
                                          startfile=lambda x: ran.append(x), create=True):
            job = self.run_command(self.add(action="open_app", fields={"what": what}), "go zebra --args; touch X", "Pip")
        return job, ran

    def test_on_a_mac(self):
        job, ran = self.opened("darwin", "Calculator")
        self.assertEqual((job["state"], ran), ("done", [(["/usr/bin/open", "-a", "Calculator"], True)]))
        self.assertEqual(self.opened("darwin", "https://example.com/x")[1], [(["/usr/bin/open", "https://example.com/x"], True)])

    def test_on_windows(self):
        self.assertEqual(self.opened("win32", "C:\\Apps\\a.exe")[1], ["C:\\Apps\\a.exe"])
        self.assertEqual(self.opened("win32", "https://example.com/")[1], ["https://example.com/"])

    def test_on_linux(self):
        with unittest.mock.patch("shutil.which", lambda name, path=None: "/usr/bin/" + name):
            self.assertEqual(self.opened("linux", "gnome-calculator")[1], [(["/usr/bin/gnome-calculator"], False)])
            self.assertEqual(self.opened("linux", "http://example.com/")[1], [(["/usr/bin/xdg-open", "http://example.com/"], True)])
        with unittest.mock.patch("shutil.which", lambda name, path=None: None):
            job, ran = self.opened("linux", "absent")
        self.assertEqual((job["state"], ran), ("failed", []))

    def test_the_words_never_reach_it(self):
        for platform in ("darwin", "win32"):
            self.assertNotIn("zebra", repr(self.opened(platform, "Thing")[1]))

    def test_one_that_will_not_open_says_so(self):
        job, _ = self.opened("darwin", "No Such App", code=1)
        self.assertEqual(job["state"], "failed")
        self.assertIn("open", job["error"])

    def test_what_may_be_opened(self):
        check = self.registry.actions["open_app"].check
        for bad in ("", "-n", "http://", "http://a b/", "file:///etc/passwd", "javascript:alert(1)", "a\nb"):
            with self.subTest(bad=bad):
                self.assertRaises(ValueError, check, {"what": bad})
        check({"what": "C:\\Program Files\\A\\a.exe"})

    @unittest.skipIf(os.name == "nt", "POSIX")
    def test_starting_something_for_real(self):
        act = self.registry.actions["open_app"]
        self.assertEqual(act.start(["/usr/bin/true"], True), 0)
        self.assertNotEqual(act.start(["/usr/bin/false"], True), 0)
        self.assertNotEqual(act.start(["/no/such/thing"], True), 0)
        self.assertEqual(act.start(["/usr/bin/true"], False), 0)


class Found(unittest.TestCase):
    def load(self, **files):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for name, text in files.items():
            with open(os.path.join(tmp.name, name + ".py"), "w") as f:
                f.write(text)
        return actions.load(tmp.name, tmp.name)

    GOOD = ("from tiinygate.actions import Action, Field\nfrom tiinygate.jobs import Result\n"
            "class A(Action):\n    name = 'aa'\n    title = 'Do a thing'\n    fields = [Field('k', 'Key', 'text')]\n"
            "    def run(self, fields, message, rest, daemon, report):\n        return Result(text='ok')\n")

    def test_the_three_that_come_with_it(self):
        with tempfile.TemporaryDirectory() as home:
            got = actions.load(home)
        self.assertEqual(sorted(got.actions), ["open_app", "script", "sing", "skill", "video", "web"])
        self.assertEqual(got.broken, [])

    def test_bad_files_are_named_and_skipped(self):
        got = self.load(good=self.GOOD, wrong="def (", raises="1/0", leaves="import sys; sys.exit()", empty="x = 1",
                        twice=self.GOOD, kind=self.GOOD.replace("'aa'", "'bb'").replace("'text'", "'colour'"),
                        unnamed=self.GOOD.replace("'aa'", "''"), _private="1/0", relative="from . import nothing_here")
        self.assertEqual(list(got.actions), ["aa"])
        self.assertEqual(sorted(b["file"] for b in got.broken),
                         ["empty.py", "kind.py", "leaves.py", "raises.py", "relative.py", "twice.py", "unnamed.py", "wrong.py"])
        for b in got.broken:
            self.assertTrue(b["why"])

    def test_boxes_are_checked(self):
        act = self.load(good=self.GOOD).actions["aa"]
        self.assertEqual(act.check({"k": " v ", "stray": "x"}), {"k": "v"})
        for bad in ({}, {"k": ""}, {"k": "a\x00"}, {"k": "x" * 5000}):
            self.assertRaises(ValueError, act.check, bad)


if __name__ == "__main__":
    unittest.main()
