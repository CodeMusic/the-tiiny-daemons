import json
import os
import re
import shutil
import tempfile
import unittest

import support  # noqa: F401
from commands_home import CommandsHome
from tiinygate import actions, page

NEW_ACTION = '''from tiinygate.actions import Action, Field
from tiinygate.jobs import Result


class Lamp(Action):
    name = "lamp"
    title = "Turn on a lamp <b>"
    fields = [Field("room", "Which room?", "choice", ["Kitchen", "Hall"])]

    def run(self, fields, message, rest, daemon, report):
        return Result(text="%s is lit: %s" % (fields["room"], rest))
'''


class Safety(CommandsHome):
    def test_page_not_on_the_gateway_port(self):
        self.assertNotEqual(self.gate_port, self.page_port)
        for path in ("/", "/page.js", "/page.css", "/api/state", "/alive"):
            status, _, data = self.raw(self.gate_port, "GET", path, headers={"Authorization": "Bearer " + self.owner, "X-Page-Token": self.page.token})
            self.assertEqual(status, 404, path)
        for path in ("/api/save", "/api/delete", "/api/on", "/api/move", "/api/try", "/api/experiments"):
            self.assertEqual(self.raw(self.gate_port, "POST", path, {}, {"Authorization": "Bearer " + self.owner, "X-Page-Token": self.page.token})[0], 404)
        for path in ("/health", "/status", "/commands"):  # nor the gateway on the page's
            self.assertEqual(self.raw(self.page_port, "GET", path, headers={"Authorization": "Bearer " + self.owner})[0], 404)
        self.assertEqual(self.page.server_address[0], "127.0.0.1")

    def test_no_way_for_a_phone_to_change_a_command(self):
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            for path in ("/commands", "/commands/c1"):
                self.assertEqual(self.raw(self.gate_port, method, path, {}, {"Authorization": "Bearer " + self.owner})[0], 404)

    def test_page_refuses_wrong_host_or_origin_or_missing_token(self):
        good = {"name": "n", "rules": [{"test": "is", "words": "go"}], "action": "open_app", "fields": {"what": "X"}}
        port = self.page_port
        hosts = ["localhost:%d" % port, "127.0.0.1", "evil.example:%d" % port, "127.0.0.1:%d" % (port + 1), "127.0.0.1.evil.example:%d" % port, "", None]
        for host in hosts:
            self.assertEqual(self.on_page("POST", "/api/save", good, Host=host)[0], 403, host)
            self.assertEqual(self.on_page("GET", "/api/state", Host=host)[0], 403, host)
            for path in ("/", "/page.js", "/page.css", "/alive"):
                self.assertEqual(self.raw(port, "GET", path, headers={"Host": host})[0], 403, host)
        for origin in ("http://evil.example", "http://localhost:%d" % port, "https://127.0.0.1:%d" % port, "null", "http://127.0.0.1", "", None):
            self.assertEqual(self.on_page("POST", "/api/save", good, Origin=origin)[0], 403, origin)
            if origin:
                self.assertEqual(self.on_page("GET", "/api/state", Origin=origin)[0], 403, origin)
        for token in ("wrong", "", None, self.page.token + "x", self.page.token[:-1], "caf\u00e9"):
            h = {"X_Page_Token": token.encode("latin-1") if token else token}
            self.assertEqual(self.on_page("POST", "/api/save", good, **h)[0], 401, token)
            self.assertEqual(self.on_page("GET", "/api/state", **h)[0], 401, token)
        self.assertEqual(self.store.list(), [])
        # in the address or a cookie it is no use
        self.assertEqual(self.on_page("GET", "/api/state?t=" + self.page.token, X_Page_Token=None)[0], 404)
        self.assertEqual(self.on_page("GET", "/api/state", X_Page_Token=None, Cookie="t=" + self.page.token)[0], 401)
        self.assertEqual(self.on_page("POST", "/api/save", good)[0], 200)

    def test_every_request_that_changes_something_needs_all_three(self):
        for path in ("/api/save", "/api/delete", "/api/on", "/api/move", "/api/try", "/api/experiments"):
            self.assertEqual(self.on_page("POST", path, {}, Host="evil.example")[0], 403)
            self.assertEqual(self.on_page("POST", path, {}, Origin="http://evil.example")[0], 403)
            self.assertEqual(self.on_page("POST", path, {}, X_Page_Token="wrong")[0], 401)
            self.assertNotIn(self.on_page("GET", path)[0], (200, 202))  # nothing changes on a GET
        self.assertNotEqual(self.on_page("OPTIONS", "/api/save")[0], 200)

    def test_a_second_host_line_is_refused(self):
        import socket
        with socket.create_connection(("127.0.0.1", self.page_port), timeout=5) as s:
            s.sendall(b"GET / HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nHost: evil.example\r\nConnection: close\r\n\r\n" % self.page_port)
            self.assertIn(b" 403 ", s.recv(4096).split(b"\r\n")[0])

    def test_headers(self):
        for path, kind in (("/", "text/html"), ("/page.js", "text/javascript"), ("/page.css", "text/css"), ("/api/state", "application/json"), ("/nothing", "application/json")):
            _, h, _ = self.raw(self.page_port, "GET", path, headers={"X-Page-Token": self.page.token})
            self.assertTrue(h["content-type"].startswith(kind), path)
            self.assertEqual((h["x-frame-options"], h["x-content-type-options"], h["cache-control"]), ("DENY", "nosniff", "no-store"))
            csp = h["content-security-policy"]
            for part in ("default-src 'none'", "script-src 'self'", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'"):
                self.assertIn(part, csp)
            self.assertNotIn("unsafe", csp)
            self.assertNotIn("access-control-allow-origin", h)

    def test_the_page_is_its_own(self):
        """No outside files, no script in the HTML, and nothing private in what is served without the token."""
        self.add("zebra", action="open_app", fields={"what": "Zebra"})
        for path in ("/", "/page.js", "/page.css"):
            status, _, data = self.raw(self.page_port, "GET", path)
            text = data.decode()
            self.assertEqual(status, 200)
            self.assertNotRegex(text, r"https?://")
            self.assertNotIn("@import", text)
            self.assertNotIn(self.page.token, text)
            self.assertNotIn("ebra", text)
        html = self.raw(self.page_port, "GET", "/")[2].decode()
        self.assertEqual(re.findall(r"<script[^>]*>", html), ['<script src="/page.js" defer>'])
        self.assertNotRegex(html, r"\son\w+=|style=")

    def test_the_token_is_new_each_run_and_long(self):
        other = page.make(self.store, self.registry, port=0)
        self.addCleanup(other.server_close)
        self.assertNotEqual(other.token, self.page.token)
        self.assertGreaterEqual(len(self.page.token), 40)

    def test_bad_bodies(self):
        for path in ("/api/save", "/api/delete", "/api/on", "/api/move", "/api/try", "/api/experiments"):
            for body in (b"", b"no", b"[]", b"5", b"[" * 60000, b"{}", {"id": 5}, {"id": ["x"], "on": 1, "by": "x", "text": 5}):
                self.assertIn(self.on_page("POST", path, body)[0], (400, 404), (path, body[:9] if isinstance(body, bytes) else body))
            self.assertEqual(self.on_page("POST", path, Content_Length="100000")[0], 413)


class Page(CommandsHome):
    def test_owner_text_is_escaped_on_the_page(self):
        bad = "<script>alert(1)</script>\"'&</textarea><img src=x onerror=alert(2)>"
        self.script("<img src=x>.py", "") if os.name != "nt" else None
        c = self.add(bad, name=bad[:60], action="open_app", fields={"what": bad})
        self.assertEqual((c["name"], c["rules"][0]["words"], c["fields"]["what"]), (bad[:60], bad, bad))
        # What carries the owner's words holds no markup at all, and can't be taken for a page:
        _, h, data = self.raw(self.page_port, "GET", "/api/state", headers={"X-Page-Token": self.page.token})
        for mark in (b"<", b">", b"&"):
            self.assertNotIn(mark, data)
        self.assertEqual((h["content-type"], h["x-content-type-options"]), ("application/json", "nosniff"))
        # and the page puts words up as text only: it has no way of making markup from them.
        js = self.raw(self.page_port, "GET", "/page.js")[2].decode()
        for way in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function", "DOMParser",
                    "createContextualFragment", "srcdoc", "setHTML", ".href", "setTimeout(\""):
            self.assertNotIn(way, js)
        self.assertIn("textContent", js)

    def test_make_change_move_turn_off_and_delete(self):
        a = self.add("a", action="open_app", fields={"what": "A"})
        b = self.add("b", action="open_app", fields={"what": "B"})
        self.assertEqual([c["id"] for c in self.state()["commands"]], [a["id"], b["id"]])
        self.assertEqual((a["confirm"], a["who"], a["on"]), (True, "owner", True))
        self.assertEqual(self.on_page("POST", "/api/move", {"id": b["id"], "by": -1})[0], 200)
        self.assertEqual([c["id"] for c in self.state()["commands"]], [b["id"], a["id"]])
        self.assertEqual(self.on_page("POST", "/api/on", {"id": a["id"], "on": False})[0], 200)
        self.assertFalse(self.state()["commands"][1]["on"])
        changed = dict(a, name="New name", confirm=False, who="everyone", on=True)
        self.assertEqual(self.on_page("POST", "/api/save", changed)[0], 200)
        self.assertEqual(self.state()["commands"][1], changed)
        self.assertEqual(self.on_page("POST", "/api/delete", {"id": b["id"]})[0], 200)
        self.assertEqual(self.state()["commands"], [changed])
        for path, body in (("/api/delete", {"id": b["id"]}), ("/api/on", {"id": b["id"], "on": True}),
                           ("/api/move", {"id": b["id"], "by": 1}), ("/api/save", b)):
            self.assertEqual(self.on_page("POST", path, body)[0], 404)

    def test_what_cannot_be_kept_says_why(self):
        good = {"name": "n", "match": "any", "rules": [{"test": "is", "words": "go"}], "action": "open_app", "fields": {"what": "X"}}
        for key, bad, word in [("name", " ", "name"), ("rules", [], "When"), ("rules", [{"test": "is", "words": "?!"}], "word"),
                               ("action", "nope", "Do"), ("fields", {}, "open"), ("who", "x", "Who")]:
            status, got = self.on_page("POST", "/api/save", dict(good, **{key: bad}))
            self.assertEqual(status, 400, key)
            self.assertIn(word, got["error"])
        self.assertEqual(self.store.list(), [])

    def test_try_it(self):
        self.add("movie night", name="Movie", action="open_app", fields={"what": "A"})
        self.assertEqual(self.on_page("POST", "/api/try", {"text": "movie night please"}), (200, {"fits": True, "name": "Movie", "rest": "please"}))
        self.assertEqual(self.on_page("POST", "/api/try", {"text": "good morning"}), (200, {"fits": False}))
        draft = {"text": "dim the lights now", "match": "any", "rules": [{"test": "starts", "words": "dim the lights"}]}
        self.assertEqual(self.on_page("POST", "/api/try", draft), (200, {"fits": True, "name": "", "rest": "now"}))
        self.assertEqual(self.on_page("POST", "/api/try", dict(draft, match="what"))[0], 400)

    def test_an_unreadable_file_is_a_sentence_and_is_left_alone(self):
        with open(self.path, "w") as f:
            f.write("{ nope")
        got = self.state()
        self.assertEqual(got["commands"], [])
        self.assertIn("can't be read", got["problem"])
        self.assertIn("no commands run", got["problem"])
        for path, body in (("/api/save", {"name": "n", "rules": [{"test": "is", "words": "go"}], "action": "open_app", "fields": {"what": "X"}}),
                           ("/api/delete", {"id": "x"}), ("/api/try", {"text": "x"})):
            status, got = self.on_page("POST", path, body)
            self.assertEqual(status, 409)
            self.assertIn("can't be read", got["error"])
        with open(self.path) as f:
            self.assertEqual(f.read(), "{ nope")

    def test_the_scripts_are_choices(self):
        self.script("movie.py", "")
        field = [a for a in self.state()["actions"] if a["name"] == "script"][0]["fields"][0]
        self.assertEqual((field["kind"], field["choices"]), ("file", ["movie.py"]))
        self.assertIn(self.scripts, field["help"])

    def test_a_command_whose_action_is_gone_can_still_be_seen_and_deleted(self):
        from tiinygate.commands import Command, Rule
        self.store.save(Command(id="x", name="Old", rules=[Rule("is", "go")], action="gone"))
        self.assertEqual(self.state()["commands"][0]["action"], "gone")
        self.assertEqual(self.on_page("POST", "/api/delete", {"id": "x"})[0], 200)

    def test_alive_says_which_run_without_the_token(self):
        _, _, data = self.raw(self.page_port, "GET", "/alive")
        self.assertEqual(json.loads(data), {"page": "tiiny-daemons", "run": self.page.run})
        self.assertNotIn(self.page.token.encode(), data)

    def test_an_action_that_goes_wrong_is_a_sentence(self):
        for e in (ZeroDivisionError("secret"), KeyError("secret"), RecursionError("secret")):
            def check(fields, e=e):
                raise e
            self.registry.actions["open_app"].check = check
            status, got = self.on_page("POST", "/api/save", {"name": "n", "rules": [{"test": "is", "words": "go"}], "action": "open_app", "fields": {}})
            self.assertEqual(status, 400, got)
            self.assertIn("could not be used", got["error"])
            self.assertNotIn("secret", got["error"])

    def test_one_that_turns_odd_later_does_not_hide_the_rest(self):
        names = [a["name"] for a in self.state()["actions"]]
        self.registry.actions["web"].title = object()
        self.assertEqual([a["name"] for a in self.state()["actions"]], [n for n in names if n != "web"])


class Malformed(CommandsHome):
    """Files with something in them that no page could be sent."""
    ODD = {"title": "title = object()", "experimental": "experimental = object()", "does": "does = object()", "queue": "queue = []",
           "label": "fields = [Field('a', object())]", "key": "fields = [Field(3, 'x')]", "help": "fields = [Field('a', 'b', help=b'x')]",
           "optional": "fields = [Field('a', 'b', optional=set())]", "choices": "fields = [Field('a', 'b', 'choice', [1])]",
           "none": "fields = None", "notfields": "fields = ['a']", "notchecked": "check = 3"}

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.action_folder = os.path.join(tmp.name, "actions")
        shutil.copytree(actions.FOLDER, self.action_folder)
        for name, line in self.ODD.items():
            with open(os.path.join(self.action_folder, "odd_%s.py" % name), "w") as f:
                f.write("from tiinygate.actions import Action, Field\nclass A(Action):\n    name = 'odd_%s'\n    title = 'Odd'\n    %s\n" % (name, line))
        with open(os.path.join(self.action_folder, "odd_bytes.py"), "wb") as f:
            f.write(b"\xff\xfe\x00")
        super().setUp()

    def test_each_is_named_and_skipped(self):
        got = self.state()
        self.assertEqual([b["file"] for b in got["broken"]], sorted("odd_%s.py" % n for n in [*self.ODD, "bytes"]))
        self.assertEqual([a["name"] for a in got["actions"] if a["name"].startswith("odd")], [])
        self.assertIn("script", [a["name"] for a in got["actions"]])
        self.assertEqual(self.phone("GET", "/commands")[0], 200)


class NewAction(CommandsHome):
    def setUp(self):
        import shutil
        import tempfile
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.action_folder = os.path.join(tmp.name, "actions")
        shutil.copytree(actions.FOLDER, self.action_folder)
        with open(os.path.join(self.action_folder, "lamp.py"), "w") as f:
            f.write(NEW_ACTION)
        with open(os.path.join(self.action_folder, "broken.py"), "w") as f:
            f.write("this is not python")
        with open(os.path.join(self.action_folder, "fickle.py"), "w") as f:
            f.write(NEW_ACTION.replace('"lamp"', '"fickle"').replace("    fields = [", "    @property\n    def fields(self):\n        1 / 0\n        return ["))
        super().setUp()

    def test_a_new_action_file_appears_on_the_page(self):
        got = self.state()
        lamp = [a for a in got["actions"] if a["name"] == "lamp"]
        self.assertEqual(lamp, [{"name": "lamp", "title": "Turn on a lamp <b>", "experimental": False, "fields": [
            {"key": "room", "label": "Which room?", "kind": "choice", "choices": ["Kitchen", "Hall"], "help": "", "optional": False}]}])
        self.assertEqual(sorted(b["file"] for b in got["broken"]), ["broken.py", "fickle.py"])
        c = self.add("light", action="lamp", fields={"room": "Hall"})
        self.assertEqual(self.run_command(c, "light please")["text"], "Hall is lit: please")
        status, _ = self.on_page("POST", "/api/save", dict(c, fields={"room": "Attic"}))
        self.assertEqual(status, 400)


if __name__ == "__main__":
    unittest.main()
