"""The commands page, where the owner makes and changes commands: a second server, on this computer only.

Any web page the owner visits can send requests to 127.0.0.1, so being on this computer is not enough. Every request must
name this exact host; one that changes something must come from this page's own origin; and everything but the empty page
itself needs a token made fresh each run. `settings` opens the browser with the token after the # of the address, which
browsers never send; page.js takes it from there and sends it as a header, which no other site's page can."""
from __future__ import annotations

import contextlib
import hashlib
import hmac
import http.client
import json
import os
import secrets
from dataclasses import asdict
from http.server import ThreadingHTTPServer
from typing import Optional, Tuple

from . import actions as actionsmod, commands, fsutil
from .server import Handler, default_log

PORT = 4711
MAX_BODY = 64 * 1024
TOKEN_HEADER = "X-Page-Token"
FOLDER = os.path.dirname(os.path.abspath(__file__))
ASSETS = {"/": ("page.html", "text/html; charset=utf-8"), "/page.js": ("page.js", "text/javascript; charset=utf-8"),
          "/page.css": ("page.css", "text/css; charset=utf-8")}
SAFETY = [("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
                                      "img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"),
          ("X-Frame-Options", "DENY"), ("X-Content-Type-Options", "nosniff"), ("Cache-Control", "no-store"),
          ("Referrer-Policy", "same-origin"), ("Cross-Origin-Opener-Policy", "same-origin"),
          ("Cross-Origin-Resource-Policy", "same-origin")]


def _run_of(token: str) -> str:
    """A name for a run that gives nothing away about its token."""
    return hashlib.sha256(b"run:" + token.encode("utf-8")).hexdigest()[:16]


class PageServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"  # on Windows it would let two programs share the port

    def __init__(self, store: commands.Commands, registry: actionsmod.Registry, port: int, log):
        super().__init__(("127.0.0.1", port), PageHandler)
        self.store, self.registry, self.log = store, registry, log
        self.token = secrets.token_urlsafe(32)
        self.run = _run_of(self.token)
        self.host = "127.0.0.1:%d" % self.server_address[1]
        self.origin = "http://" + self.host

    def handle_error(self, request, client_address):
        pass  # no traceback: PageHandler has logged what matters

    # ---- telling `settings`, which is another process ----
    def announce(self, path: str) -> None:
        fsutil.write_private(path, json.dumps({"port": self.server_address[1], "token": self.token}) + "\n")

    def withdraw(self, path: str) -> None:
        told = _told(path)
        if told is not None and told[1] == self.token:
            with contextlib.suppress(OSError):
                os.unlink(path)


def make(store: commands.Commands, registry: actionsmod.Registry, port: int = PORT, log=None) -> PageServer:
    return PageServer(store, registry, port, log or default_log)


def _told(path: str) -> Optional[Tuple[int, str]]:
    try:
        d = json.loads(fsutil.read_text(path) or "")
        port, token = d["port"], d["token"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return (port, token) if isinstance(port, int) and 0 < port < 65536 and isinstance(token, str) and token else None


def find(path: str) -> Optional[str]:
    """The address that opens the running page, or None. What answers on the port must be the very run that wrote the file."""
    told = _told(path)
    if told is None:
        return None
    port, token = told
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        conn.request("GET", "/alive")
        if json.loads(conn.getresponse().read(4096)) != {"page": "tiiny-daemons", "run": _run_of(token)}:
            return None
    except (OSError, http.client.HTTPException, ValueError):
        return None
    finally:
        conn.close()
    return "http://127.0.0.1:%d/#%s" % (port, token)


class _No(Exception):
    """A request that can't be done: a code, and a sentence for the page."""

    def __init__(self, code: int, why: str):
        super().__init__(why)
        self.code, self.why = code, why


class PageHandler(Handler):
    """Shares the gateway handler's reading, replying and one-line logging, and none of its routes."""

    def _head(self, code, ctype, length, extra=()):
        super()._head(code, ctype, length, list(extra) + SAFETY)

    def _reply(self, code: int, obj) -> None:
        # As json.dumps makes it, and with no < > & in it either, so it can't be read as markup wherever it lands.
        data = json.dumps(obj).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026").encode("ascii")
        self._head(code, "application/json", len(data))
        if self.command != "HEAD":
            self.wfile.write(data)

    def _refuse(self, code: int, why: str) -> None:
        self.close_connection = True  # its body, if any, is left unread
        self._reply(code, {"error": why})

    def _dispatch(self, method: str) -> None:
        srv = self.server
        self._label = "page"
        if self.headers.get_all("Host") != [srv.host]:
            return self._refuse(403, "wrong address")
        origins = self.headers.get_all("Origin") or []
        if origins != [srv.origin] and (origins or method not in ("GET", "HEAD")):
            return self._refuse(403, "wrong origin")
        if method == "GET" and self.path in ASSETS:
            return self._asset(*ASSETS[self.path])
        if method == "GET" and self.path == "/alive":
            return self._reply(200, {"page": "tiiny-daemons", "run": srv.run})
        get, post = {"/api/state": self._state}, {"/api/save": self._save, "/api/delete": self._delete, "/api/on": self._on,
                                                  "/api/move": self._move, "/api/try": self._try, "/api/experiments": self._experiments}
        do = {"GET": get, "POST": post}.get(method, {}).get(self.path)
        if do is None:
            return self._refuse(404, "not found")
        self._label = "page" + self.path[4:]
        sent = self.headers.get(TOKEN_HEADER, "").encode("utf-8", "replace")
        if not hmac.compare_digest(sent, srv.token.encode("utf-8")):
            return self._refuse(401, "this page is from another time the gateway ran")
        try:
            if method == "GET":
                return self._reply(200, do())
            body = self._body(MAX_BODY)
            if body is None:
                return None
            try:
                req = json.loads(body)
            except (ValueError, RecursionError):
                req = None
            if not isinstance(req, dict):
                raise _No(400, "That could not be read.")
            self._reply(200, do(req))
        except _No as e:
            self._reply(e.code, {"error": e.why})
        except commands.Unreadable:
            self._reply(409, {"error": self._unreadable()})
        except KeyError:
            self._reply(404, {"error": "That command isn't there any more. Reload the page."})
        except ValueError as e:  # only commands.py's and the actions' own sentences, for the owner to read
            self._reply(400, {"error": str(e)})

    def _asset(self, name: str, ctype: str) -> None:
        with open(os.path.join(FOLDER, name), "rb") as f:
            data = f.read()
        self._head(200, ctype, len(data))
        self.wfile.write(data)

    def _unreadable(self) -> str:
        return ("The file your commands are kept in (%s) can't be read, so no commands run for now. I have left it as it is. "
                "Put back a good copy, or move it somewhere else to start again with none." % self.server.store.path)

    # ---- what the page asks for ----
    def _state(self):
        srv = self.server
        try:
            found, problem = [asdict(c) for c in srv.store.list()], ""
            experiments = srv.store.experiments()
        except commands.Unreadable:
            found, problem, experiments = [], self._unreadable(), False
        return {"commands": found, "experiments": experiments, "problem": problem, "actions": srv.registry.describe(), "broken": srv.registry.broken}

    @staticmethod
    def _id(req) -> str:
        if not isinstance(req.get("id"), str):
            raise _No(400, "That could not be read.")
        return req["id"]

    def _save(self, req):
        srv = self.server
        new = not req.get("id")
        command = commands.parse(dict(req, id=secrets.token_hex(8) if new else req["id"]))
        if not command.rules:
            raise _No(400, "When: add at least one line.")
        if not all(commands.words_of(r.words) for r in command.rules):
            raise _No(400, "When: every line needs at least one word (letters or numbers).")
        action = srv.registry.actions.get(command.action)
        if action is None:
            raise _No(400, "Choose what to Do.")
        try:
            kept = action.check(command.fields)
            command.fields.update(kept)
            for stray in set(command.fields) - {f.key for f in action.fields}:
                del command.fields[stray]
            commands.parse(asdict(command))  # what the action made of them can be kept, and read back
        except Exception as e:
            if type(e) is ValueError:  # the action's own sentence
                raise
            raise _No(400, "What this one does could not be used: there is a mistake in its action file.") from None
        srv.store.save(command, new=new)
        return {"command": asdict(command)}

    def _delete(self, req):
        self.server.store.remove(self._id(req))
        return {}

    def _on(self, req):
        if not isinstance(req.get("on"), bool):
            raise _No(400, "That could not be read.")
        self.server.store.set_on(self._id(req), req["on"])
        return {}

    def _experiments(self, req):
        if not isinstance(req.get("on"), bool):
            raise _No(400, "That could not be read.")
        self.server.store.set_experiments(req["on"])
        return {}

    def _move(self, req):
        if req.get("by") not in (-1, 1):
            raise _No(400, "That could not be read.")
        self.server.store.move(self._id(req), int(req["by"]))
        return {}

    def _try(self, req):
        """Which command a message would set off: the ones kept, or (given rules) the one being made. Nothing is run."""
        text = req.get("text")
        if not isinstance(text, str) or len(text) > commands.MAX_TEXT:
            raise _No(400, "That message is too long.")
        if "rules" in req:
            match = req.get("match", "any")
            tried = [commands.Command("draft", "", commands.parse_rules(match, req["rules"]), "draft", match)]
        else:
            tried = self.server.store.list()
        hit = commands.first(tried, commands.clean_text(text))
        return {"fits": True, "name": hit[0].name, "rest": hit[1]} if hit else {"fits": False}
