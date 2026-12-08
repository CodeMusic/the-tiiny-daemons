"""A gateway and the commands page over a temporary settings folder, on free ports, for the tests of commands."""
import http.client
import json
import os
import tempfile
import threading
import time
import unittest

import support  # noqa: F401
from tiinygate import actions, page, server
from tiinygate.commands import Commands
from tiinygate.config import Config
from tiinygate.jobs import Jobs
from tiinygate.phones import Phones


def wait_until(what, timeout=10):
    end = time.time() + timeout
    while not what() and time.time() < end:
        time.sleep(0.02)
    return what()


class CommandsHome(unittest.TestCase):
    action_folder = actions.FOLDER

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = os.path.join(self.tmp.name, "home")
        self.scripts = os.path.join(self.home, "scripts")
        os.makedirs(self.scripts)
        self.path = os.path.join(self.home, "commands.json")
        self.store = Commands(self.path)
        self.registry = actions.load(self.home, self.action_folder)
        self.phones = Phones(os.path.join(self.home, "phones.json"))
        self.log = []
        cfg = Config(tiiny_url="http://127.0.0.1:9", tiiny_key="tiiny-key-not-real", port=0)
        self.jobs = Jobs(os.path.join(self.home, "jobs"))
        self.gate = self.start(server.make(cfg, self.phones, log=self.log.append, jobs=self.jobs,
                                           commands=self.store, actions=self.registry))
        self.page = self.start(page.make(self.store, self.registry, port=0, log=self.log.append))
        self.gate_port, self.page_port = self.gate.server_address[1], self.page.server_address[1]
        self.owner = self.phones.pair(self.phones.code("owner"), "Owner phone")[0]
        self.chat = self.phones.pair(self.phones.code("chat"), "Chat phone")[0]

    def start(self, srv):
        threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        self.addCleanup(lambda: (srv.shutdown(), srv.server_close()))
        return srv

    # ---- asking ----
    def raw(self, port, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            c.putrequest(method, path, skip_host=True)
            headers = dict(headers or {})
            headers.setdefault("Host", "127.0.0.1:%d" % port)
            if body is not None:
                body = body if isinstance(body, bytes) else json.dumps(body).encode()
                headers["Content-Length"] = str(len(body))
            for k, v in headers.items():
                if v is not None:
                    c.putheader(k, v)
            c.endheaders(body)
            r = c.getresponse()
            return r.status, {k.lower(): v for k, v in r.getheaders()}, r.read()
        finally:
            c.close()

    def phone(self, method, path, body=None, key=None):
        status, _, data = self.raw(self.gate_port, method, path, body, {"Authorization": "Bearer " + (key or self.owner)})
        return status, json.loads(data)

    def on_page(self, method, path, body=None, **headers):
        """A request as the page itself makes it; a header given as None is left out."""
        h = {"X-Page-Token": self.page.token}
        if method != "GET":
            h["Origin"] = "http://127.0.0.1:%d" % self.page_port
        h.update({k.replace("_", "-"): v for k, v in headers.items()})
        status, _, data = self.raw(self.page_port, method, path, body, h)
        return status, json.loads(data)

    def state(self):
        status, got = self.on_page("GET", "/api/state")
        self.assertEqual(status, 200, got)
        return got

    def add(self, words="go", action="script", fields=None, test="starts", **more):
        """Make a command through the page, and return it as the page gives it back."""
        body = {"name": more.pop("name", words), "match": "any", "rules": [{"test": test, "words": words}],
                "action": action, "fields": fields or {}}
        body.update(more)
        status, got = self.on_page("POST", "/api/save", body)
        self.assertEqual(status, 200, got)
        return got["command"]

    def script(self, name, code):
        """A Python script in the scripts folder."""
        path = os.path.join(self.scripts, name)
        with open(path, "w", encoding="utf-8") as f:
            f.write(code)
        return path

    def run_command(self, command, text, daemon="", key=None, timeout=15):
        """Ask for a command from a phone and wait for its job to finish."""
        status, job = self.phone("POST", "/commands/%s/run" % command["id"], {"text": text, "daemon": daemon}, key)
        self.assertEqual(status, 202, job)
        end = time.time() + timeout
        while job["state"] not in ("done", "failed") and time.time() < end:
            time.sleep(0.02)
            job = self.phone("GET", "/jobs/" + job["id"], key=key)[1]
        return job

    def job_file(self, job):
        status, headers, data = self.raw(self.gate_port, "GET", "/jobs/%s/file" % job["id"],
                                         headers={"Authorization": "Bearer " + self.owner})
        return status, headers.get("content-type"), data
