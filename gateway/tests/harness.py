"""A gateway at home, a stand-in Tiiny, and stand-in minds (all on free local ports) for the tests of Task 4."""
import http.client
import json
import os
import tempfile
import threading
import time
import unittest

import support  # noqa: F401
from tiinygate import server, songs, standin
from tiinygate.config import Config, Mind
from tiinygate.jobs import Jobs
from tiinygate.phones import Phones

ALPHA_KEY, BETA_KEY, ACE_KEY, SING_KEY = "alpha-key-not-real", "beta-key-not-real", "ace-key-not-real", "sing-key-not-real"


class Home(unittest.TestCase):
    """Tiiny first; Alpha (stays home) and Beta (leaves home) are chat minds; Ace and Voice make songs."""

    def setUp(self):
        self.addCleanup(setattr, songs, "POLL_S", songs.POLL_S)
        songs.POLL_S = 0.02
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.tiiny = standin.start()
        self.alpha = standin.start(key=ALPHA_KEY)
        self.beta = standin.start(key=BETA_KEY)
        self.ace = standin.start_mini(standin.AceStandin(ACE_KEY))
        self.voice = standin.start_mini(standin.SingStandin(SING_KEY))
        for s in (self.tiiny, self.alpha, self.beta, self.ace, self.voice):
            self.addCleanup(s.stop)
        self.alpha.speech, self.beta.speech = b"RIFF-alpha-voice", b"RIFF-beta-voice"
        self.minds = [
            Mind("Alpha", self.alpha.url, ALPHA_KEY, think="alpha-think", quick="alpha-quick", speak="alpha-speak"),
            Mind("Beta", self.beta.url, BETA_KEY, think="beta-think", speak="beta-speak", leaves_home=True),
            Mind("Ace", self.ace.url, ACE_KEY, kind="acestep", leaves_home=True),
            Mind("Voice", self.voice.url, SING_KEY, kind="singing"),
        ]
        self.cfg = Config(tiiny_url=self.tiiny.url, tiiny_key=standin.KEY, port=0, minds=self.minds)
        self.phones = Phones(os.path.join(self.tmp.name, "phones.json"))
        self.jobs = Jobs(os.path.join(self.tmp.name, "jobs"))
        self.log = []
        self.gate = server.make(self.cfg, self.phones, log=self.log.append, jobs=self.jobs)
        self.gate.first_byte_s = 0.4  # the 20 s of the real thing, scaled
        self.gate.poll_s = 0.05
        threading.Thread(target=self.gate.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        self.addCleanup(self._stop_gate)
        self.port = self.gate.server_address[1]
        self.key = self.phones.pair(self.phones.code("owner"), "Phone One")[0]
        self.other_key = self.phones.pair(self.phones.code("chat"), "Phone Two")[0]

    def _stop_gate(self):
        self.gate.shutdown()
        self.gate.server_close()

    def conn(self, timeout=10):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        self.addCleanup(c.close)
        return c

    def ask(self, method, path, body=None, headers=None, key=None):
        """(status, response headers as a lowercase dict, body bytes)."""
        c = self.conn()
        h = {"Authorization": "Bearer " + (key or self.key)}
        h.update(headers or {})
        if body is not None and not isinstance(body, bytes):
            body = json.dumps(body).encode("utf-8")
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        data = r.read()
        return r.status, {k.lower(): v for k, v in r.getheaders()}, data

    def chat(self, headers=None, key=None, **req):
        body = dict(model="phone-model", messages=[{"role": "user", "content": "hi"}], stream=True)
        body.update(req)
        return self.ask("POST", "/v1/chat/completions", body, headers, key)

    def speak(self, headers=None, key=None, **req):
        body = dict(model="phone-voice", input="hello there", voice="daemon-voice", instructions="a small clear voice")
        body.update(req)
        return self.ask("POST", "/v1/audio/speech", body, headers, key)

    def logged(self, n, timeout=5):
        """The log once it holds n lines: the gateway writes a request's line just after the reply is finished, so a
        test that has read a reply must wait for the line rather than assume it is there."""
        self.wait_for(lambda: len(self.log) >= n, timeout)
        return list(self.log)

    def wait_for(self, what, timeout=5):
        end = time.time() + timeout
        while not what() and time.time() < end:
            time.sleep(0.02)
        return what()
