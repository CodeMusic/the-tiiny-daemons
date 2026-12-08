import contextlib
import http.client
import io
import json
import os
import plistlib
import re
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import support  # noqa: F401
from commands_home import wait_until
from tiinygate import cli, config, standin
from tiinygate.commands import Command, Commands, Rule

REAL_DEFAULT = cli.LOCAL_CLOUD  # read before any test can change it
from tiinygate.phones import Phones

LOCAL_KEY = "local-cloud-key-not-real"
TYPED_KEY = " " + standin.KEY[:8] + " \n" + standin.KEY[8:] + "\n"  # a key as pasted: spaces and a newline in it


class FakeCtx(cli.Context):
    """A scripted terminal: prompts are answered by the first answer whose words appear in the prompt."""

    def __init__(self, answers=None, secrets=None, **kw):
        super().__init__(**kw)
        self.said, self.complained, self.asked, self.ran = [], [], [], []
        self.answers = dict(answers or {})
        self.secrets = list(secrets or [])
        self.secret_prompts = []
        self.out = self.said.append
        self.err = self.complained.append
        self.ask = self._ask
        self.secret = self._secret
        self.run = lambda argv: self.ran.append(argv) or 0
        self.log = lambda line: None
        self.local_cloud = free_url()  # never the real 4000 unless a test says so
        self.python = "/usr/bin/pythonX"
        self.page_port = 0  # never the real 4711
        self.opened = []
        self.open_page = lambda url: self.opened.append(url) or True  # never a real browser

    def _ask(self, prompt, default=""):
        self.asked.append(prompt)
        for words, value in self.answers.items():
            if words.lower() in prompt.lower():
                return value
        return default

    def _secret(self, prompt):
        self.secret_prompts.append(prompt)
        if not self.secrets:
            raise AssertionError("asked for a key nobody planned to type: " + prompt)
        return self.secrets.pop(0)

    @property
    def text(self):
        return "\n".join(self.said + self.complained)


def free_url():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return "http://127.0.0.1:%d" % port


class LiteLLMStandin(ThreadingHTTPServer):
    """What the DAEMONS local cloud answers on a cheap check: /health/liveliness, and a model list that needs its key."""
    daemon_threads = True

    def __init__(self):
        super().__init__(("127.0.0.1", 0), _LiteHandler)

    @property
    def url(self):
        return "http://127.0.0.1:%d" % self.server_address[1]


class _LiteHandler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path == "/health/liveliness":
            body, code = b'"I\'m alive!"', 200
        elif self.path == "/v1/models" and self.headers.get("Authorization") == "Bearer " + LOCAL_KEY:
            body, code = b'{"data":[{"id":"seer-home"}]}', 200
        else:
            body, code = b'{"error":"no"}', 401
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        # No Context made in a test can reach the real local cloud, even one made without FakeCtx.
        self.addCleanup(setattr, cli, "LOCAL_CLOUD", cli.LOCAL_CLOUD)
        cli.LOCAL_CLOUD = free_url()
        self.home = os.path.join(self.tmp.name, "home")
        self.tiiny = standin.start()
        self.addCleanup(self.tiiny.stop)

    def ctx(self, *a, **kw):
        return FakeCtx(*a, **kw)

    def run_cli(self, ctx, *argv):
        return cli.main(list(argv) + ["--home", self.home], ctx)

    @property
    def cfg_path(self):
        return os.path.join(self.home, "config.json")

    def setup_ok(self, minds=()):
        cfg = config.Config(tiiny_url=self.tiiny.url, tiiny_key=standin.KEY, port=0, minds=list(minds))
        config.save(self.cfg_path, cfg)
        return cfg

    def serve_in_thread(self, ctx, *argv):
        ready, box = threading.Event(), {}
        ctx.serving = lambda s: (box.update(server=s), ready.set())
        t = threading.Thread(target=lambda: box.update(code=self.run_cli(ctx, "serve", *argv)), daemon=True)
        t.start()
        self.assertTrue(ready.wait(10), ctx.text)

        def stop():
            box["server"].shutdown()
            t.join(10)

        self.addCleanup(stop)
        return box

    def get(self, port, path, method="GET", body=None, key=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        h = {"Authorization": "Bearer " + key} if key else {}
        if body is not None:
            body = json.dumps(body)
            h["Content-Type"] = "application/json"
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, data


class SetupTests(Base):
    def test_setup_rejects_wrong_key(self):
        ctx = self.ctx({"address": self.tiiny.url}, ["not-the-key"])
        code = self.run_cli(ctx, "setup")
        self.assertEqual(code, 1)
        self.assertFalse(os.path.exists(self.cfg_path), "a wrong key must not be saved")
        self.assertIn("TiinyOS > Settings > API Key", ctx.text)
        self.assertNotIn("not-the-key", ctx.text)
        self.assertNotIn("Traceback", ctx.text)

    def test_setup_saves_a_good_key_privately_and_never_prints_it(self):
        ctx = self.ctx({"address": self.tiiny.url}, [TYPED_KEY])
        self.assertEqual(self.run_cli(ctx, "setup"), 0, ctx.text)
        cfg = config.load(self.cfg_path)
        self.assertEqual(cfg.tiiny_key, standin.KEY, "spaces and newlines are stripped from a typed key")
        self.assertEqual(cfg.tiiny_url, self.tiiny.url)
        self.assertEqual(cfg.port, 4710)
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(os.stat(self.cfg_path).st_mode), 0o600)
        self.assertNotIn(standin.KEY, ctx.text)
        self.assertNotIn(standin.KEY, " ".join(ctx.asked + ctx.secret_prompts))
        self.assertIn("serve", ctx.text)  # says what to do next

    def test_setup_adds_http_to_a_bare_address(self):
        bare = self.tiiny.url.replace("http://", "") + "/"
        ctx = self.ctx({"address": bare}, [standin.KEY])
        self.assertEqual(self.run_cli(ctx, "setup"), 0, ctx.text)
        self.assertEqual(config.load(self.cfg_path).tiiny_url, self.tiiny.url)

    def test_setup_says_when_nothing_answers(self):
        ctx = self.ctx({"address": free_url()}, [standin.KEY])
        self.assertEqual(self.run_cli(ctx, "setup"), 1)
        self.assertIn("Nothing answered", ctx.text)
        self.assertFalse(os.path.exists(self.cfg_path))

    def test_setup_says_when_the_address_is_not_an_address(self):
        ctx = self.ctx({"address": "http://"}, [standin.KEY])
        self.assertEqual(self.run_cli(ctx, "setup"), 1)
        self.assertIn("address", ctx.text)

    def test_setup_offers_local_cloud_when_4000_answers(self):
        lite = LiteLLMStandin()
        threading.Thread(target=lite.serve_forever, daemon=True).start()
        self.addCleanup(lambda: (lite.shutdown(), lite.server_close()))
        ctx = self.ctx({"address": self.tiiny.url, "local cloud": "y"}, [standin.KEY, LOCAL_KEY])
        ctx.local_cloud = lite.url
        self.assertEqual(self.run_cli(ctx, "setup"), 0, ctx.text)
        self.assertTrue(any("local cloud" in p.lower() for p in ctx.asked))
        cfg = config.load(self.cfg_path)
        self.assertEqual(len(cfg.minds), 1)
        m = cfg.minds[0]
        self.assertEqual((m.think, m.quick, m.url, m.key, m.kind), ("seer-home", "seer-home", lite.url, LOCAL_KEY, "openai"))
        self.assertFalse(m.leaves_home)
        with open(self.cfg_path) as f:
            self.assertNotIn("seer-talk", f.read())
        self.assertNotIn(LOCAL_KEY, ctx.text)

    def test_setup_offers_nothing_more_when_local_cloud_declined(self):
        lite = LiteLLMStandin()
        threading.Thread(target=lite.serve_forever, daemon=True).start()
        self.addCleanup(lambda: (lite.shutdown(), lite.server_close()))
        ctx = self.ctx({"address": self.tiiny.url}, [standin.KEY])  # no secret for it: asking one would raise
        ctx.local_cloud = lite.url
        self.assertEqual(self.run_cli(ctx, "setup"), 0, ctx.text)
        self.assertTrue(any("local cloud" in p.lower() for p in ctx.asked))
        self.assertEqual(config.load(self.cfg_path).minds, [])

    def test_setup_does_not_offer_when_nothing_is_on_4000(self):
        ctx = self.ctx({"address": self.tiiny.url}, [standin.KEY])
        self.assertEqual(self.run_cli(ctx, "setup"), 0)
        self.assertFalse(any("local cloud" in p.lower() for p in ctx.asked))

    def test_setup_does_not_add_a_local_cloud_whose_key_is_wrong(self):
        lite = LiteLLMStandin()
        threading.Thread(target=lite.serve_forever, daemon=True).start()
        self.addCleanup(lambda: (lite.shutdown(), lite.server_close()))
        ctx = self.ctx({"address": self.tiiny.url, "local cloud": "y"}, [standin.KEY, "wrong"])
        ctx.local_cloud = lite.url
        self.assertEqual(self.run_cli(ctx, "setup"), 0)
        self.assertEqual(config.load(self.cfg_path).minds, [])
        self.assertIn("minds add", ctx.text)

    def test_setup_again_keeps_the_minds_and_port(self):
        self.setup_ok([config.Mind("Alpha", "http://127.0.0.1:1", "k", think="t")])
        cfg = config.load(self.cfg_path)
        cfg.port = 4999
        config.save(self.cfg_path, cfg)
        ctx = self.ctx({"address": self.tiiny.url}, [standin.KEY])
        self.assertEqual(self.run_cli(ctx, "setup"), 0)
        again = config.load(self.cfg_path)
        self.assertEqual([m.name for m in again.minds], ["Alpha"])
        self.assertEqual(again.port, 4999)


class ServeTests(Base):
    def test_serve_before_setup_says_to_set_up(self):
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "serve"), 1)
        self.assertIn("setup", ctx.text)
        self.assertNotIn("Traceback", ctx.text)

    def test_serve_with_unreadable_settings(self):
        os.makedirs(self.home)
        with open(self.cfg_path, "w") as f:
            f.write("{ this is not json")
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "serve"), 1)
        self.assertIn("can't be read", ctx.text)
        self.assertIn("setup", ctx.text)

    def test_serve_port_in_use(self):
        self.setup_ok()
        hog = socket.socket()
        hog.bind(("127.0.0.1", 0))
        hog.listen(1)
        self.addCleanup(hog.close)
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "serve", "--port", str(hog.getsockname()[1])), 1)
        self.assertIn("already in use", ctx.text)

    def test_serve_answers_health_on_this_computer_only(self):
        self.setup_ok()
        ctx = self.ctx()
        box = self.serve_in_thread(ctx)
        port = box["server"].server_address[1]
        self.assertEqual(box["server"].server_address[0], "127.0.0.1")
        status, body = self.get(port, "/health")
        self.assertEqual(status, 200)
        self.assertIn("tiiny-daemons", body.decode())
        self.assertIn("http://127.0.0.1:%d" % port, ctx.text)
        self.assertNotIn(standin.KEY, ctx.text)

    def test_serve_warns_when_the_tiiny_is_away_and_goes_on(self):
        cfg = self.setup_ok()
        cfg.tiiny_url = free_url()
        config.save(self.cfg_path, cfg)
        ctx = self.ctx()
        self.serve_in_thread(ctx)
        self.assertIn("did not answer", ctx.text)


class SettingsPageTests(Base):
    def page_json(self):
        with open(os.path.join(self.home, "page.json")) as f:
            return json.load(f)

    def test_settings_opens_the_page_while_serve_runs(self):
        self.setup_ok()
        box = self.serve_in_thread(self.ctx())
        told = self.page_json()
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(os.stat(os.path.join(self.home, "page.json")).st_mode), 0o600)
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "settings"), 0, ctx.text)
        self.assertEqual(ctx.opened, ["http://127.0.0.1:%d/#%s" % (told["port"], told["token"])])
        self.assertNotIn(told["token"], ctx.text)
        self.assertNotEqual(told["port"], box["server"].server_address[1])
        self.assertEqual(self.get(told["port"], "/")[0], 200)

    def test_settings_shows_the_link_when_no_browser_opens(self):
        self.setup_ok()
        self.serve_in_thread(self.ctx())
        ctx = self.ctx()
        ctx.open_page = lambda url: False
        self.assertEqual(self.run_cli(ctx, "settings"), 0)
        self.assertIn(self.page_json()["token"], ctx.text)

    def test_settings_when_serve_is_not_running(self):
        for kind in ("absent", "stale", "damaged", "odd"):
            os.makedirs(self.home, exist_ok=True)
            path = os.path.join(self.home, "page.json")
            if kind == "stale":
                with open(path, "w") as f:
                    json.dump({"port": int(free_url().rsplit(":", 1)[1]), "token": "x" * 43}, f)
            elif kind != "absent":
                with open(path, "w") as f:
                    f.write({"damaged": "{ nope", "odd": '{"port": "x", "token": 5}'}[kind])
            ctx = self.ctx()
            self.assertEqual(self.run_cli(ctx, "settings"), 1, kind)
            self.assertIn("serve", ctx.text)
            self.assertNotIn("unexpected", ctx.text)
            self.assertEqual(ctx.opened, [])

    def test_settings_never_gives_the_token_to_something_else_on_the_port(self):
        lite = LiteLLMStandin()
        threading.Thread(target=lite.serve_forever, daemon=True).start()
        self.addCleanup(lambda: (lite.shutdown(), lite.server_close()))
        os.makedirs(self.home)
        with open(os.path.join(self.home, "page.json"), "w") as f:
            json.dump({"port": lite.server_address[1], "token": "x" * 43}, f)
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "settings"), 1)
        self.assertEqual(ctx.opened, [])

    def test_the_gateway_still_serves_when_the_pages_port_is_taken(self):
        self.setup_ok()
        hog = socket.socket()
        hog.bind(("127.0.0.1", 0))
        hog.listen(1)
        self.addCleanup(hog.close)
        ctx = self.ctx()
        box = self.serve_in_thread(ctx, "--page-port", str(hog.getsockname()[1]))
        self.assertEqual(self.get(box["server"].server_address[1], "/health")[0], 200)
        self.assertEqual(len([x for x in ctx.said if "--page-port" in x]), 1)
        self.assertFalse(os.path.exists(os.path.join(self.home, "page.json")))

    def test_the_gateway_still_serves_when_the_page_cannot_be_announced(self):
        self.setup_ok()
        os.mkdir(os.path.join(self.home, "page.json"))  # so nothing can be written there
        ctx = self.ctx()
        box = self.serve_in_thread(ctx)
        self.assertEqual(self.get(box["server"].server_address[1], "/health")[0], 200)
        self.assertEqual(len([x for x in ctx.said if "page.json" in x]), 1)
        self.assertNotIn("To make commands", ctx.text)

    def test_the_token_goes_when_serve_stops_and_is_never_said(self):
        self.setup_ok()
        ctx = self.ctx()
        box = self.serve_in_thread(ctx)
        token = self.page_json()["token"]
        box["server"].shutdown()
        self.assertTrue(wait_until(lambda: box.get("code") == 0))
        self.assertFalse(os.path.exists(os.path.join(self.home, "page.json")))
        self.assertNotIn(token, ctx.text)

    def test_serve_makes_the_scripts_folder_and_offers_commands(self):
        self.setup_ok()
        box = self.serve_in_thread(self.ctx())
        self.assertTrue(os.path.isdir(os.path.join(self.home, "scripts")))
        self.assertEqual(sorted(box["server"].actions.actions), ["open_app", "script", "sing", "skill", "video", "web"])
        p = Phones(os.path.join(self.home, "phones.json"))
        key = p.pair(p.code("owner"), "P")[0]
        self.assertEqual(self.get(box["server"].server_address[1], "/commands", key=key), (200, b'{"commands": []}'))


@unittest.skipIf(os.name == "nt", "signals")
class StoppedTests(Base):
    def kill(self, pid):
        with contextlib.suppress(ProcessLookupError):
            os.kill(pid, signal.SIGKILL)

    def alive(self, pid):
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False

    def test_being_told_to_stop_ends_scripts_and_the_page(self):
        """The real program, sent SIGTERM as a start-at-login service is, with a script running and another waiting."""
        self.setup_ok()
        pids = os.path.join(self.tmp.name, "pids")
        os.makedirs(os.path.join(self.home, "scripts"))
        with open(os.path.join(self.home, "scripts", "slow.py"), "w") as f:
            f.write("import os, time\nwith open(%r, 'a') as f:\n    f.write('%%d\\n' %% os.getpid())\ntime.sleep(60)\n" % pids)
        Commands(os.path.join(self.home, "commands.json")).save(
            Command(id="slow", name="Slow", rules=[Rule("is", "go")], action="script", fields={"script": "slow.py"}))
        p = Phones(os.path.join(self.home, "phones.json"))
        key = p.pair(p.code("owner"), "P")[0]
        said = os.path.join(self.tmp.name, "said")
        with open(said, "w") as out:
            proc = subprocess.Popen([sys.executable, "-m", "tiinygate", "serve", "--page-port", "0", "--home", self.home],
                                    cwd=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."), stdout=out, stderr=out)
        self.addCleanup(proc.wait)
        self.addCleanup(lambda: proc.poll() is None and proc.kill())

        def read(path):
            if not os.path.exists(path):
                return ""
            with open(path) as f:
                return f.read()

        def started():
            return [int(x) for x in read(pids).split("\n")[:-1]]
        self.addCleanup(lambda: [self.kill(x) for x in started()])
        told = os.path.join(self.home, "page.json")
        self.assertTrue(wait_until(lambda: os.path.exists(told)), read(said))
        port = int(re.search(r"listening on http://127.0.0.1:(\d+)", read(said)).group(1))
        for _ in range(2):
            self.assertEqual(self.get(port, "/commands/slow/run", "POST", {"text": "go"}, key)[0], 202)
        self.assertTrue(wait_until(lambda: len(started()) == 1), read(said))
        proc.send_signal(signal.SIGTERM)
        proc.wait(15)
        self.assertEqual(proc.returncode, 0, read(said))
        self.assertFalse(os.path.exists(told))
        self.assertEqual(len(started()), 1)
        self.assertEqual(os.listdir(os.path.join(self.home, "jobs")), [])
        self.assertTrue(wait_until(lambda: not self.alive(started()[0]), 3), "the script was left running")


class PairTests(Base):
    def phones(self):
        return Phones(os.path.join(self.home, "phones.json"))

    def test_pair_prints_code_and_ten_minutes(self):
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "pair"), 0)
        code = [w for w in ctx.text.replace("-", "").split() if len(w) == 8 and w.isalnum() and w.upper() == w]
        self.assertTrue(code, ctx.text)
        self.assertIn("10 minutes", ctx.text)
        got = self.phones().pair(code[0], "Test phone")
        self.assertEqual(got[1], "owner")
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(os.stat(os.path.join(self.home, "phones.json")).st_mode), 0o600)

    def test_pair_chat_only(self):
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "pair", "--chat-only"), 0)
        self.assertIn("chat only", ctx.text)
        code = [w for w in ctx.text.replace("-", "").split() if len(w) == 8 and w.isalnum() and w.upper() == w][0]
        self.assertEqual(self.phones().pair(code, "P")[1], "chat")

    def test_pair_works_while_serve_is_running(self):
        self.setup_ok()
        box = self.serve_in_thread(self.ctx())
        port = box["server"].server_address[1]
        pc = self.ctx()
        self.assertEqual(self.run_cli(pc, "pair"), 0)
        code = [w for w in pc.text.replace("-", "").split() if len(w) == 8 and w.isalnum() and w.upper() == w][0]
        status, body = self.get(port, "/pair", "POST", {"code": code, "name": "My phone"})
        self.assertEqual(status, 200, body)
        key = json.loads(body)["key"]
        status, _ = self.get(port, "/status", key=key)
        self.assertEqual(status, 200)
        lc = self.ctx()
        self.run_cli(lc, "phones")
        self.assertIn("My phone", lc.text)

    def test_phones_lists_and_revoke_removes(self):
        p = self.phones()
        p.pair(p.code("owner"), "Kitchen iPad")
        p.pair(p.code("chat"), "Guest phone")
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "phones"), 0)
        self.assertIn("Kitchen iPad", ctx.text)
        self.assertIn("owner", ctx.text)
        self.assertIn("chat", ctx.text)
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "revoke", "Guest", "phone"), 0)
        self.assertEqual([x.name for x in self.phones().list()], ["Kitchen iPad"])

    def test_revoke_unknown_name_says_so(self):
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "revoke", "Nobody"), 1)
        self.assertIn("No phone named", ctx.text)
        self.assertIn("phones", ctx.text)

    def test_phones_with_none_says_how_to_pair(self):
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "phones"), 0)
        self.assertIn("pair", ctx.text)

    def test_unreadable_phones_file_is_a_sentence(self):
        os.makedirs(self.home)
        with open(os.path.join(self.home, "phones.json"), "w") as f:
            f.write("not json")
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "phones"), 1)
        self.assertIn("can't be read", ctx.text)
        self.assertIn("Delete", ctx.text)  # the remedy for this file: delete it and pair again
        self.assertIn("phones.json", ctx.text)
        self.assertIn("pair", ctx.text)
        self.assertNotIn("setup", ctx.text, "setup never touches the phones file")

    def test_unreadable_settings_remedy_is_setup(self):
        os.makedirs(self.home)
        with open(self.cfg_path, "w") as f:
            f.write("{ nope")
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "serve"), 1)
        self.assertIn("setup", ctx.text)
        self.assertNotIn("Delete", ctx.text)

    def test_hints_name_a_command_that_exists_on_the_platform(self):
        for platform, want, unwanted in (("win32", "py -m tiinygate pair", "python3"), ("darwin", "python3 -m tiinygate pair", "py -m")):
            ctx = self.ctx()
            ctx.platform = platform
            self.run_cli(ctx, "phones")
            self.assertIn(want, ctx.text)
            self.assertNotIn(unwanted, ctx.text)
        ctx = self.ctx()
        ctx.platform = "win32"
        self.run_cli(ctx, "serve")
        self.assertIn("py -m tiinygate setup", ctx.text)


class MindsTests(Base):
    def alpha(self):
        s = standin.start(key="alpha-key-not-real")
        self.addCleanup(s.stop)
        return s

    def test_minds_lists_without_keys(self):
        self.setup_ok([config.Mind("Alpha", "http://127.0.0.1:9", "alpha-key-not-real", think="a-think", leaves_home=True),
                       config.Mind("Ace", "http://127.0.0.1:8", "ace-key", kind="acestep")])
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "minds"), 0)
        self.assertIn("Alpha", ctx.text)
        self.assertIn("a-think", ctx.text)
        self.assertIn("leaves home", ctx.text)
        self.assertIn("stays home", ctx.text)
        self.assertNotIn("alpha-key-not-real", ctx.text)
        self.assertNotIn("ace-key", ctx.text)

    def test_a_mind_may_not_take_the_tiinys_name_or_the_phones(self):
        self.setup_ok()
        for name in ("tiiny", "TIINY", " Tiiny ", "phone", "Phone", "PHONE "):
            ctx = self.ctx()
            self.assertEqual(self.run_cli(ctx, "minds", "add", "--name", name, "--url", "http://127.0.0.1:9", "--think", "t"), 1, name)
            self.assertIn("can't be named", ctx.text)
        self.assertEqual(config.load(self.cfg_path).minds, [])

    def test_a_name_that_is_not_words_is_a_settings_file_that_cannot_be_read(self):
        for name in (7, None, ["Alpha"], {}):
            self.setup_ok([config.Mind("Alpha", "http://127.0.0.1:9", "alpha-key-not-real", think="a")])
            with open(self.cfg_path) as f:
                data = json.load(f)
            data["minds"][0]["name"] = name
            with open(self.cfg_path, "w") as f:
                json.dump(data, f)
            ctx = self.ctx()
            self.assertEqual(self.run_cli(ctx, "serve"), 1, name)
            self.assertIn("can't be read", ctx.text)
            ctx = self.ctx({"address": self.tiiny.url}, [standin.KEY])
            self.assertEqual(self.run_cli(ctx, "setup"), 0, name)
            self.assertIn("can't be read", ctx.text)

    def test_one_so_named_by_hand_is_a_sentence(self):
        self.setup_ok([config.Mind("Alpha", "http://127.0.0.1:9", "alpha-key-not-real", think="a")])
        with open(self.cfg_path) as f:
            text = f.read()
        with open(self.cfg_path, "w") as f:
            f.write(text.replace('"Alpha"', '"Phone"'))
        for command in ("minds", "serve"):
            ctx = self.ctx()
            self.assertEqual(self.run_cli(ctx, command), 1)
            self.assertIn("can't be named Phone", ctx.text)
            self.assertIn(self.cfg_path, ctx.text)
        ctx = self.ctx({"address": self.tiiny.url}, [standin.KEY])
        self.assertEqual(self.run_cli(ctx, "setup"), 1, "which would otherwise lose the owner's other minds")

    def test_minds_none_says_how_to_add(self):
        self.setup_ok()
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "minds"), 0)
        self.assertIn("minds add", ctx.text)

    def test_add_a_mind_asks_for_its_key_unseen_and_whether_it_leaves_home(self):
        self.setup_ok()
        a = self.alpha()
        ctx = self.ctx({"name": "Alpha", "address": a.url, "thinking": "a-think", "quick": "a-quick", "speak": ""},
                       ["alpha-key-not-real"])
        self.assertEqual(self.run_cli(ctx, "minds", "add"), 0, ctx.text)
        self.assertTrue(any("leave" in p.lower() for p in ctx.asked))
        m = config.load(self.cfg_path).minds[0]
        self.assertEqual((m.name, m.kind, m.think, m.quick, m.key, m.leaves_home),
                         ("Alpha", "openai", "a-think", "a-quick", "alpha-key-not-real", False))
        self.assertNotIn("alpha-key-not-real", ctx.text)

    def test_add_with_options_and_leaves_home_yes(self):
        self.setup_ok()
        a = self.alpha()
        ctx = self.ctx({"leave": "yes"}, ["alpha-key-not-real"])
        self.assertEqual(self.run_cli(ctx, "minds", "add", "--name", "Far", "--url", a.url, "--think", "t"), 0, ctx.text)
        self.assertTrue(config.load(self.cfg_path).minds[0].leaves_home)

    def test_there_is_no_way_to_pass_a_key_on_the_command_line(self):
        self.setup_ok()
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()) as noise:
            self.run_cli(self.ctx(), "minds", "add", "--key", "x")
        self.assertIn("unrecognized", noise.getvalue())

    def test_a_mind_may_not_be_named_tiiny(self):
        self.setup_ok()
        for name in ("tiiny", "TiInY", " TIINY "):
            ctx = self.ctx({"leave": "no"}, ["k"])
            self.assertEqual(self.run_cli(ctx, "minds", "add", "--name", name, "--url", "http://127.0.0.1:9", "--think", "t"), 1)
            self.assertIn("tiiny", ctx.text.lower())
        self.assertEqual(config.load(self.cfg_path).minds, [])

    def test_a_name_in_use_and_a_bad_kind_are_refused(self):
        self.setup_ok([config.Mind("Alpha", "http://127.0.0.1:9", "k", think="t")])
        ctx = self.ctx({}, ["k"])
        self.assertEqual(self.run_cli(ctx, "minds", "add", "--name", "alpha", "--url", "http://127.0.0.1:9", "--think", "t"), 1)
        self.assertIn("already", ctx.text)
        ctx = self.ctx({}, ["k"])
        self.assertEqual(self.run_cli(ctx, "minds", "add", "--name", "B", "--kind", "magic", "--url", "http://127.0.0.1:9"), 1)
        self.assertIn("openai, acestep, singing", ctx.text)

    def test_an_openai_mind_needs_a_model_name(self):
        self.setup_ok()
        ctx = self.ctx({}, ["k"])
        self.assertEqual(self.run_cli(ctx, "minds", "add", "--name", "B", "--url", "http://127.0.0.1:9"), 1)
        self.assertIn("model", ctx.text)

    def test_add_an_acestep_mind_needs_no_models(self):
        self.setup_ok()
        ctx = self.ctx({"leave": "n"}, ["k"])
        self.assertEqual(self.run_cli(ctx, "minds", "add", "--name", "Ace", "--kind", "acestep", "--url", "http://127.0.0.1:9"), 0, ctx.text)
        self.assertEqual(config.load(self.cfg_path).minds[0].kind, "acestep")
        self.assertIn("did not answer", ctx.text)  # saved anyway, and said so

    def test_test_one_mind_and_remove(self):
        a = self.alpha()
        self.setup_ok([config.Mind("Alpha", a.url, "alpha-key-not-real", think="t"),
                       config.Mind("Dead", free_url(), "k", think="t")])
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "minds", "test", "Alpha"), 0)
        self.assertIn("answered", ctx.text)
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "minds", "test", "Dead"), 1)
        self.assertIn("did not answer", ctx.text)
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "minds", "test", "Nobody"), 1)
        self.assertIn("No mind named", ctx.text)
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "minds", "remove", "dead"), 0)
        self.assertEqual([m.name for m in config.load(self.cfg_path).minds], ["Alpha"])

    def test_a_name_with_spaces_works_quoted_or_not(self):
        self.setup_ok([config.Mind("DAEMONS home", free_url(), "k", think="t")])
        for argv in (("minds", "test", "DAEMONS home"), ("minds", "test", "DAEMONS", "home")):
            ctx = self.ctx()
            self.run_cli(ctx, *argv)
            self.assertIn("DAEMONS home did not answer", ctx.text)
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "minds", "remove", "daemons", "HOME"), 0, ctx.text)
        self.assertEqual(config.load(self.cfg_path).minds, [])

    def test_minds_before_setup_says_to_set_up(self):
        ctx = self.ctx()
        self.assertEqual(self.run_cli(ctx, "minds"), 1)
        self.assertIn("setup", ctx.text)


class LoginTests(Base):
    def folder(self):
        return os.path.join(self.tmp.name, "agents")

    def run_login(self, platform, answers=None):
        ctx = self.ctx(answers)
        ctx.platform = platform
        code = self.run_cli(ctx, "start-at-login", "--folder", self.folder())
        return ctx, code

    def files(self):
        return os.listdir(self.folder())

    def test_start_at_login_writes_launchd_systemd_or_task(self):
        self.setup_ok()
        with open(self.cfg_path) as f:
            secret = json.load(f)["tiiny_key"]
        # launchd
        ctx, code = self.run_login("darwin")
        self.assertEqual(code, 0, ctx.text)
        (name,) = [f for f in self.files() if f.endswith(".plist")]
        with open(os.path.join(self.folder(), name), "rb") as f:
            plist = plistlib.load(f)
        self.assertEqual(plist["ProgramArguments"][:4], ["/usr/bin/pythonX", "-m", "tiinygate", "serve"])
        self.assertIn(self.home, plist["ProgramArguments"])
        self.assertTrue(plist["RunAtLoad"])
        self.assertTrue(os.path.isdir(plist["WorkingDirectory"]))
        self.assertIn("launchctl", ctx.text)
        self.assertIn(os.path.join(self.folder(), name), ctx.text)
        self.assertEqual(ctx.ran, [], "nothing is turned on unless asked")
        # systemd
        ctx, code = self.run_login("linux")
        self.assertEqual(code, 0, ctx.text)
        with open(os.path.join(self.folder(), "tiiny-daemons.service")) as f:
            unit = f.read()
        self.assertIn("/usr/bin/pythonX -m tiinygate serve", unit)
        self.assertIn("WantedBy=default.target", unit)
        self.assertIn("\nRestart=on-failure\nRestartSec=10\n", unit)  # or a few quick failures and it gives up for good
        self.assertIn("systemctl --user enable --now", ctx.text)
        # Task Scheduler
        ctx, code = self.run_login("win32")
        self.assertEqual(code, 0, ctx.text)
        with open(os.path.join(self.folder(), "tiiny-daemons-task.xml"), "rb") as f:
            raw = f.read()
        task = raw.decode("utf-16")
        self.assertIn("<LogonTrigger>", task)
        self.assertIn("tiinygate", task)
        self.assertIn("schtasks", ctx.text)
        # none of the files holds a key
        for fname in self.files():
            with open(os.path.join(self.folder(), fname), "rb") as f:
                data = f.read()
            self.assertNotIn(secret.encode(), data)
            self.assertNotIn(secret.encode("utf-16-le"), data)

    def test_the_offer_to_turn_it_on_defaults_to_no_and_runs_one_command_on_yes(self):
        ctx, _ = self.run_login("linux")
        self.assertEqual(ctx.ran, [])
        ctx, code = self.run_login("linux", {"turn it on": "y"})
        self.assertEqual(code, 0)
        self.assertEqual(len(ctx.ran), 1)
        self.assertEqual(ctx.ran[0][:4], ["systemctl", "--user", "enable", "--now"])

    def test_an_unknown_platform_is_a_sentence(self):
        ctx, code = self.run_login("plan9")
        self.assertEqual(code, 1)
        self.assertIn("plan9", ctx.text)
        self.assertFalse(os.path.exists(self.folder()))

    def test_a_path_with_spaces_and_markup_is_kept_whole(self):
        ctx = self.ctx()
        ctx.platform, ctx.python = "win32", "C:\\Program Files\\Python & Co\\python.exe"
        self.assertEqual(self.run_cli(ctx, "start-at-login", "--folder", self.folder()), 0)
        with open(os.path.join(self.folder(), "tiiny-daemons-task.xml"), "rb") as f:
            self.assertIn("Python &amp; Co", f.read().decode("utf-16"))
        ctx.platform = "linux"
        self.assertEqual(self.run_cli(ctx, "start-at-login", "--folder", self.folder()), 0)
        with open(os.path.join(self.folder(), "tiiny-daemons.service")) as f:
            self.assertIn('"C:\\\\Program Files\\\\Python & Co\\\\python.exe"', f.read())


class DemoTests(Base):
    def test_demo_runs_a_gateway_over_the_stand_in_with_its_own_settings(self):
        ctx = self.ctx()
        ready, box = threading.Event(), {}
        ctx.serving = lambda s: (box.update(server=s), ready.set())
        t = threading.Thread(target=lambda: box.update(code=cli.main(["demo", "--port", "0"], ctx)), daemon=True)
        t.start()
        self.assertTrue(ready.wait(10), ctx.text)
        port = box["server"].server_address[1]
        code = [w for w in ctx.text.replace("-", "").split() if len(w) == 8 and w.isalnum() and w.upper() == w][0]
        self.assertIn("10 minutes", ctx.text)
        self.assertIn("pretend", ctx.text.lower())
        status, body = self.get(port, "/pair", "POST", {"code": code, "name": "Demo phone"})
        self.assertEqual(status, 200, body)
        key = json.loads(body)["key"]
        status, body = self.get(port, "/v1/chat/completions", "POST",
                                {"model": "x", "messages": [{"role": "user", "content": "hi"}]}, key=key)
        self.assertEqual(status, 200, body)
        self.assertIn(b"Hello", body)
        status, body = self.get(port, "/tiiny/store", key=key)
        self.assertGreater(len(json.loads(body)), 90, "a store as long as the real one")
        second = [w for w in ctx.text.replace("-", "").split() if len(w) == 8 and w.isalnum() and w.upper() == w][1]
        status, body = self.get(port, "/pair", "POST", {"code": second, "name": "Guest"})
        self.assertEqual(json.loads(body)["kind"], "chat")
        box["server"].shutdown()
        t.join(10)
        self.assertEqual(box.get("code"), 0)
        self.assertFalse(os.path.exists(self.home), "demo must not touch the settings folder")

    def test_demo_never_reads_the_real_home(self):
        ctx = self.ctx()
        ready, box = threading.Event(), {}
        ctx.serving = lambda s: (box.update(server=s), ready.set())
        ctx.env = {"TIINY_DAEMONS_HOME": self.home}
        t = threading.Thread(target=lambda: cli.main(["demo", "--port", "0"], ctx), daemon=True)
        t.start()
        self.assertTrue(ready.wait(10))
        box["server"].shutdown()
        t.join(10)
        self.assertFalse(os.path.exists(self.home))


class HomeTests(Base):
    def test_the_environment_can_point_it_elsewhere(self):
        ctx = self.ctx()
        ctx.env = {"TIINY_DAEMONS_HOME": self.home}
        self.assertEqual(cli.main(["pair"], ctx), 0)
        self.assertTrue(os.path.exists(os.path.join(self.home, "phones.json")))

    def test_the_local_cloud_address_can_be_pointed_elsewhere_by_the_environment(self):
        self.assertEqual(cli.Context(env={"TIINY_DAEMONS_LOCAL_CLOUD": "http://127.0.0.1:1"}).local_cloud, "http://127.0.0.1:1")
        self.assertEqual(REAL_DEFAULT, "http://127.0.0.1:4000")
        self.assertEqual(cli.Context(env={}).local_cloud, cli.LOCAL_CLOUD)
        self.assertNotEqual(cli.LOCAL_CLOUD, REAL_DEFAULT, "tests must never be able to reach the real default")

    def test_no_command_shows_the_list(self):
        ctx = self.ctx()
        self.assertEqual(cli.main([], ctx), 0)
        self.assertIn("setup", ctx.text)
        self.assertIn("demo", ctx.text)


if __name__ == "__main__":
    unittest.main()
