"""The gateway's HTTP door: listed routes only, the Tiiny's key swapped in, chat streamed both ways."""
from __future__ import annotations

import json
import os
import queue
import select
import socket
import stat
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Optional

from . import actions as actionsmod, commands as commandsmod, minds, routes, songs, upstream
from .config import Config
from .jobs import MAX_FILE, Busy, JobError, Jobs, Result
from .phones import Limiter, Phones

VERSION = 1
MAX_BODY = 16 * 1024 * 1024
PAIR_BODY = 8 * 1024
COMMAND_BODY = 64 * 1024
MAX_REPLY = 20000  # characters of a command's reply
KEEPALIVE_S = 15
POLL_S = 0.5
CONNECTOR_HOST = "connector.api.tiiny"
PAIRING, KEYS = "pairing", "keys"  # one name for every caller: they all arrive from the tunnel, and Limiter never forgets a name


def default_log(line: str) -> None:
    sys.stderr.write(line + "\n")
    sys.stderr.flush()


def open_chat(server, request: dict, allow: str = "home", task: str = "think", gone=None):
    """Where a chat request goes: the Tiiny, and when it is refused, away or silent, the owner's other minds (minds.run).
    What comes back reads like an Upstream, plus .mind (who answered) and .tried (who was left first)."""
    targets = minds.chain(server.config, task, allow)
    target, stream = minds.run(targets, request, server.first_byte_s, gone=gone, budget_s=server.choose_budget_s,
                               commit_s=server.commit_s, final_s=server.wait_on_s, read_s=server.wait_on_s,
                               loaded=server.loaded)
    if isinstance(stream, minds.PendingStream):  # 200 is only a promise here: reached once it has really answered
        stream.on_answered = lambda: server.health.reached(target.name)
    elif stream.status == 200:
        server.health.reached(target.name)
    return stream


def open_speech(server, request: dict, allow: str = "home", gone=None):
    """Where a speech request goes: the Tiiny's voice first, then a home mind that speaks, on the same rules as chat."""
    targets = minds.chain(server.config, "speak", allow)
    target, stream = minds.run(targets, request, server.first_byte_s, gone=gone, speech=True,
                               budget_s=server.choose_budget_s, final_s=minds.SPEECH_S, read_s=minds.SPEECH_S)
    if stream.status == 200:
        server.health.reached(target.name)
    return stream


def _no_link(path: str, flags: int) -> int:
    """For open(): a link is not followed, nor a pipe waited for."""
    if not hasattr(os, "O_NOFOLLOW") and os.path.islink(path):  # Windows
        raise OSError("a link")
    return os.open(path, flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))


class Gateway(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, config: Config, phones: Phones, log=None, limiter: Optional[Limiter] = None,
                 jobs: Optional[Jobs] = None, commands: Optional[commandsmod.Commands] = None,
                 actions: Optional[actionsmod.Registry] = None):
        super().__init__(("127.0.0.1", config.port), Handler)
        self.config = config
        self.phones = phones
        self.jobs = jobs or Jobs()
        self.commands = commands  # None: this gateway has none
        self.actions = actions or actionsmod.Registry()
        for action in self.actions.actions.values():
            action.config = config
        self.health = minds.Health()
        self.loaded = minds.Loaded()
        self.first_byte_s = minds.FIRST_BYTE_S
        self.choose_budget_s = minds.CHOOSE_BUDGET_S
        self.commit_s = minds.COMMIT_S
        self.wait_on_s = minds.WAIT_ON_S
        self._swept = time.monotonic()
        self.limiter = limiter or Limiter()
        self.log = log or default_log
        self.told_unreadable = False  # the owner is told once that phones.json can't be read, not at every request
        self.keepalive_s = KEEPALIVE_S
        self.poll_s = POLL_S
        self.open_chat = open_chat
        self.open_speech = open_speech

    def service_actions(self):  # called by serve_forever between requests: old finished jobs go even when nobody asks
        if time.monotonic() - self._swept >= 60:
            self._swept = time.monotonic()
            self.jobs.sweep()

    def handle_error(self, request, client_address):
        # No traceback, and nothing from the exception's text: only what kind it was.
        kind = sys.exc_info()[0]
        if kind is not None and not issubclass(kind, (ConnectionError, socket.timeout)):
            self.log("error %s" % kind.__name__)


def make(config: Config, phones: Phones, log=None, limiter: Optional[Limiter] = None,
         jobs: Optional[Jobs] = None, commands: Optional[commandsmod.Commands] = None,
         actions: Optional[actionsmod.Registry] = None) -> Gateway:
    return Gateway(config, phones, log=log, limiter=limiter, jobs=jobs, commands=commands, actions=actions)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 30  # seconds of silence from a caller (headers, body, or a phone that stopped reading) before the thread is freed
    server_version = "tiiny-daemons"
    sys_version = ""

    # Nothing the library would log (it prints request lines, which can hold anything): one line of ours instead.
    def log_message(self, *args):
        pass

    def log_request(self, *args):
        pass

    def _method(self):
        self._serve(self.command)

    do_GET = do_POST = do_DELETE = do_PUT = do_PATCH = do_HEAD = do_OPTIONS = _method

    # ---- one request ----
    def _serve(self, method: str) -> None:
        t0 = time.monotonic()
        self._label, self._code, self._who, self._note, self._via = "unlisted", 0, "-", "", ""
        try:
            self._dispatch(method)
        except (ConnectionError, socket.timeout):
            self._note = "hangup"
            self.close_connection = True
        except Exception as e:
            self._note = "error %s" % type(e).__name__
            self.close_connection = True
            if not self._code:
                try:
                    self._json(500, {"error": "gateway error"})
                except OSError:
                    pass
        finally:
            line = "%s %s %s %s %.2fs" % (method, self._label, self._code or "-", self._who, time.monotonic() - t0)
            self.server.log((line + " " + self._note + self._via).rstrip())

    def _dispatch(self, method: str) -> None:
        route = routes.match(method, self.path)
        if route is None:
            self.close_connection = True
            return self._json(404, {"error": "not found"})
        self._label = route.name
        phone = None
        if route.kind != "open":
            try:
                phone = self.server.phones.check(self._bearer())
            except Exception as e:  # unreadable phone list: nobody gets in
                self._no_phones(e)
                self.close_connection = True
                return self._json(401, {"error": "gateway cannot check phones"})  # not "no valid key": the app would forget its own
            self.server.told_unreadable = False
            if phone is None:
                self.close_connection = True
                if not self.server.limiter.ok(KEYS):  # looked at only now: a good key always gets in, whatever a stranger does
                    return self._json(429, {"error": "too many wrong keys; wait a while"}, [("Retry-After", "600")])
                self.server.limiter.failed(KEYS)
                return self._json(401, {"error": "no valid key"})
            self._who = phone.kind
            if route.kind == "owner" and phone.kind != "owner":
                self.close_connection = True
                return self._json(403, {"error": "owner phones only"})
        body = self._body(PAIR_BODY if route.kind == "open" else COMMAND_BODY if route.name == "commands" else MAX_BODY)
        if body is None:
            return
        getattr(self, "_do_" + route.name, self._model_action)(route, body, phone)

    def _no_phones(self, e: Exception) -> None:
        self._note = "phones unreadable (%s)" % type(e).__name__
        if not self.server.told_unreadable:
            self.server.told_unreadable = True
            self.server.log("The file of paired phones (%s) can't be read, so no phone can get in. I have left it as it is. Put back a "
                            "good copy, or delete it and pair each phone again." % self.server.phones.path)

    def _bearer(self) -> str:
        head = self.headers.get("Authorization", "")
        scheme, _, key = head.partition(" ")
        key = key.strip()
        return key if scheme.lower() == "bearer" and 0 < len(key) <= 200 else ""

    def _allow(self, phone) -> str:
        """How far this request may go. Out of the home only for an owner's phone, whatever a phone says."""
        allow = minds.clean_allow(self.headers.get("X-Allow"))
        return "home" if allow == "world" and phone.kind != "owner" else allow

    def _body(self, limit: int) -> Optional[bytes]:
        """The request body, or None after answering 4xx (and hanging up, since the body is left unread)."""
        if self.headers.get("Transfer-Encoding"):
            self.close_connection = True
            self._json(411, {"error": "send a Content-Length"})
            return None
        raw = self.headers.get("Content-Length", "0")
        if not raw.isdigit():
            self.close_connection = True
            self._json(400, {"error": "bad Content-Length"})
            return None
        n = int(raw)
        if n > limit:
            self.close_connection = True
            self._json(413, {"error": "body too large"})
            return None
        data = self.rfile.read(n) if n else b""
        if len(data) != n:
            raise ConnectionError("short body")
        return data

    # ---- replying ----
    def _head(self, code: int, ctype: str, length: Optional[int], extra=()) -> None:
        self._code = code
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        if length is not None:
            self.send_header("Content-Length", str(length))
        else:
            self.send_header("Connection", "close")
            self.close_connection = True
        for k, v in extra:
            self.send_header(k, v)
        if self.close_connection and length is not None:
            self.send_header("Connection", "close")
        self.end_headers()

    def _json(self, code: int, obj, extra=()) -> None:
        data = json.dumps(obj).encode("utf-8")
        self._head(code, "application/json", len(data), extra)
        if self.command != "HEAD":
            self.wfile.write(data)

    def _upstream_failed(self) -> None:
        self._json(502, {"error": "the Tiiny did not answer"})

    def _ask(self, route_name: str, method="GET", body=None, timeout=30, host=None, path=None):
        cfg = self.server.config
        return upstream.ask(cfg.tiiny_url, cfg.tiiny_key, method, path or routes.upstream_path(routes.Route("chat", route_name)),
                            body, timeout=timeout, host=host)

    def _relay(self, up: upstream.Upstream) -> None:
        """Hand the Tiiny's answer to the phone as it arrives; status and content type, nothing else of its headers."""
        if up.status in (401, 403):  # the gateway's own key was refused: not something the phone can mend
            up.close()
            return self._upstream_failed()
        who = [("X-Mind", up.mind)] if up.status == 200 and getattr(up, "mind", None) else []
        try:
            self._head(up.status, up.content_type, up.length, who)
            while True:
                piece = up.read()
                if not piece:
                    break
                self.wfile.write(piece)
        except upstream.UpstreamError:
            self.close_connection = True
        finally:
            up.close()

    def _tiiny_json(self, route_name: str, shape=None, path=None, method="GET", host=None):
        """A small answer from the Tiiny, optionally reshaped; unreachable is 502, unreadable is 502."""
        try:
            up = self._ask(route_name, method=method, host=host, path=path)
        except upstream.UpstreamError:
            return self._upstream_failed()
        if shape is None or up.status != 200:
            return self._relay(up)
        try:
            data = shape(json.loads(up.read_all(8 * 1024 * 1024)))
        except (upstream.UpstreamError, ValueError, AttributeError, TypeError):
            return self._upstream_failed()
        finally:
            up.close()
        self._json(200, data)

    # ---- the open routes ----
    def _do_health(self, route, body, phone):
        self._json(200, {"gateway": "tiiny-daemons", "version": VERSION})

    def _do_pair(self, route, body, phone):
        srv = self.server
        if not srv.limiter.ok(PAIRING):
            return self._json(429, {"error": "too many wrong codes; wait a while"}, [("Retry-After", "600")])
        try:
            req = json.loads(body)
            code, name = req["code"], req.get("name", "")
            if not isinstance(code, str) or not isinstance(name, str):
                raise ValueError
        except (ValueError, KeyError, TypeError):
            return self._json(400, {"error": "send {code, name}"})
        try:
            got = srv.phones.pair(code, name)
        except Exception as e:
            self._no_phones(e)
            return self._json(503, {"error": "gateway cannot pair now"})
        if got is None:
            srv.limiter.failed(PAIRING)
            return self._json(403, {"error": "code not accepted"})
        self._json(200, {"key": got[0], "kind": got[1]})

    # ---- the chat routes ----
    def _do_status(self, route, body, phone):
        srv = self.server

        def tiiny_up():
            try:
                up = self._ask("running", timeout=2)
            except upstream.UpstreamError:
                return False
            try:
                return up.status == 200
            finally:
                up.close()

        # ok for a mind: it answered a quick check just now, or answered a request lately. All checks at once, 3 s at most.
        tiiny, oks = srv.health.status(srv.config, tiiny_up)
        minds_out = [{"name": m.name, "ok": ok, "leavesHome": m.leaves_home, "think": bool(m.think),
                      "speak": bool(m.speak), "music": m.kind in ("acestep", "singing"), "sings": m.kind == "singing"}
                     for m, ok in zip(srv.config.minds, oks)]
        self._json(200, {"tiiny": tiiny, "kind": phone.kind, "minds": minds_out})

    def _do_speech(self, route, body, phone):
        try:
            req = json.loads(body)
        except (ValueError, RecursionError):
            req = None
        if not isinstance(req, dict):
            return self._json(400, {"error": "send a JSON object"})
        try:  # X-Task is ignored here: the route says it is speech
            up = self.server.open_speech(self.server, req, allow=self._allow(phone), gone=self._gone)
        except minds.Cancelled:
            self._note = "hangup"
            self.close_connection = True
            return
        except upstream.UpstreamError:
            return self._upstream_failed()
        self._note_via(up)
        self._relay(up)

    def _note_via(self, up) -> None:
        mind = getattr(up, "mind", None)
        if mind and up.status == 200:
            tried = getattr(up, "tried", None)
            self._via = " via=%s%s" % (mind, " after " + ",".join(tried) if tried else "")

    # ---- jobs: work too long for one request ----
    def _do_jobs(self, route, body, phone):
        srv = self.server
        if self.command == "POST" and not route.args:
            return self._start_song(body, phone)
        if self.command != "GET" or not route.args:
            return self._json(405, {"error": "not allowed"})
        if len(route.args) == 2:
            return self._job_file(route.args[0], phone)
        ident = route.args[0]
        if ident.startswith("asked-"):  # by the phone's own name for it: the reply that had ours may have been lost
            got = srv.jobs.asked(ident[len("asked-"):], phone.key_hash)
        else:
            got = srv.jobs.get(ident, phone.key_hash)
        if got is None:  # unknown, expired, or another phone's: the same answer
            return self._json(404, {"error": "no such job"})
        self._json(200, got)

    def _start_song(self, body, phone):
        srv = self.server
        try:
            req = json.loads(body)
        except (ValueError, RecursionError):
            req = None
        try:
            song = songs.parse(req)
        except ValueError as e:  # parse's messages are its own words, never the caller's
            return self._json(400, {"error": str(e)})
        allow = self._allow(phone)
        cfg, health = srv.config, srv.health

        def work(report):
            return songs.make(cfg, health, song, allow, report)

        try:
            ident = srv.jobs.start("song", work, phone.key_hash, song.request)
        except Busy:
            return self._json(429, {"error": "songs are waiting already; try again soon"}, [("Retry-After", "60")])
        self._note = "job"
        self._json(202, srv.jobs.get(ident, phone.key_hash))

    def _job_file(self, ident, phone):
        jobs = self.server.jobs
        got = jobs.file(ident, phone.key_hash)
        if got is None:
            if jobs.state_of(ident, phone.key_hash) in ("queued", "making"):
                return self._json(409, {"error": "not finished"})
            return self._json(404, {"error": "no such file"})
        try:
            f = open(got[0], "rb", opener=_no_link)  # what made it may still be at it
        except OSError:
            return self._json(404, {"error": "no such file"})
        with f:
            now = os.fstat(f.fileno())
            if not stat.S_ISREG(now.st_mode) or now.st_size > MAX_FILE:
                return self._json(404, {"error": "no such file"})
            self._head(200, got[1], now.st_size, [("Cache-Control", "no-store")])
            left = now.st_size
            while left:
                piece = f.read(min(65536, left))
                if not piece:
                    self.close_connection = True  # so the phone isn't left waiting for the rest
                    break
                self.wfile.write(piece)
                left -= len(piece)

    # ---- the owner's commands: a phone may list them and ask for one, and never make or change one (page.py) ----
    def _do_commands(self, route, body, phone):
        srv = self.server
        try:
            found = srv.commands.list() if srv.commands else []
            experiments = self.headers.get("X-Experiments") == "on" and bool(srv.commands) and srv.commands.experiments()
        except commandsmod.Unreadable:
            return self._json(503, {"error": "the home computer can't read its commands"})
        does = srv.actions.actions
        found = [c for c in found if c.on and c.action in does and (experiments or not does[c.action].experimental)]
        if route.args:
            return self._run_command(next((c for c in found if c.id == route.args[0]), None), body, phone)
        self._json(200, {"commands": [
            {"id": c.id, "name": c.name, "match": c.match, "rules": [{"test": r.test, "words": r.words} for r in c.rules],
             "confirm": c.confirm, **({"does": does[c.action].does} if does[c.action].does else {})} for c in found if commandsmod.may_use(c, phone.kind)]})

    def _run_command(self, command, body, phone):
        srv = self.server
        if command is None:
            return self._json(404, {"error": "no such command"})
        if not commandsmod.may_use(command, phone.kind):
            return self._json(403, {"error": "owner phones only"})
        try:
            req = json.loads(body)
            text, daemon = req["text"], req.get("daemon", "")
            if not isinstance(text, str) or not isinstance(daemon, str) or len(text) > commandsmod.MAX_TEXT:
                raise ValueError
        except (ValueError, KeyError, TypeError, RecursionError):
            return self._json(400, {"error": "send {text, daemon}, the text up to %d letters" % commandsmod.MAX_TEXT})
        text, daemon = commandsmod.clean_text(text), commandsmod.clean_daemon(daemon)
        rest = commandsmod.fits(command, text)
        if rest is None:
            return self._json(409, {"error": "that message does not fit the command"})
        phones, store, action = srv.phones, srv.commands, srv.actions.actions[command.action]

        def work(report):
            try:
                allowed = not action.experimental or store.experiments()
                now = store.find(command.id) if allowed else None  # it may have waited, and the owner changed it, or cut off the phone, meanwhile
            except commandsmod.Unreadable:
                now = None
            if now != command:
                raise JobError("that command was changed just now; try again")
            try:
                asker = next((p for p in phones.list() if p.key_hash == phone.key_hash), None)
            except Exception:  # unreadable phone list: nobody gets in
                asker = None
            if asker is None or not commandsmod.may_use(command, asker.kind):
                raise JobError("this phone may no longer use that command")
            result = action.run(dict(command.fields), text, rest, daemon, report)
            if not isinstance(result, Result) or not isinstance(result.text, str):
                raise JobError("the command came back with nothing")
            result.text = commandsmod.clean_text(result.text)[:MAX_REPLY]
            return result

        try:
            ident = srv.jobs.start(action.queue, work, phone.key_hash)
        except Busy:
            return self._json(429, {"error": "commands are waiting already; try again soon"}, [("Retry-After", "30")])
        self._note = "job"
        self._json(202, srv.jobs.get(ident, phone.key_hash))

    def _do_models(self, route, body, phone):
        self._tiiny_json("models")

    def _do_store(self, route, body, phone):
        self._tiiny_json("store")

    def _do_npu(self, route, body, phone):
        self._tiiny_json("npu", _without_identity)

    def _do_agents(self, route, body, phone):
        def shape(rows):  # the compose file is large and may hold the device's own settings
            return [{k: v for k, v in r.items() if k != "compose_file"} for r in rows]
        self._tiiny_json("agents", shape)

    def _do_connectors(self, route, body, phone):
        def shape(data):  # name and whether it is connected; no detail, no token, nothing else
            return {"connectors": [{"name": n, "connected": bool(c.get("connected"))}
                                   for n, c in sorted(data["channels"].items())]}
        self._tiiny_json("connectors", shape, host=CONNECTOR_HOST)

    # ---- the owner routes ----
    def _model_action(self, route, body, phone):
        method = "DELETE" if route.name == "delete" else "POST"
        self._tiiny_json(route.name, method=method, path=routes.upstream_path(route))

    # ---- chat ----
    def _do_chat(self, route, body, phone):
        try:
            req = json.loads(body)
        except ValueError:
            req = None
        if not isinstance(req, dict):
            return self._json(400, {"error": "send a JSON object"})
        joined = req.get("stream") is not True  # OpenAI's default: no stream asked, one answer
        req["stream"] = True  # always: a silent Tiiny is kept alive by its stream, never by one long answer
        allow, task = self._allow(phone), minds.clean_task(self.headers.get("X-Task"))
        try:
            up = self.server.open_chat(self.server, req, allow=allow, task=task, gone=self._gone)
        except minds.Cancelled:  # the phone left while the gateway was choosing; whoever was asked has been let go
            self._note = "hangup"
            self.close_connection = True
            return
        except upstream.UpstreamError:
            return self._upstream_failed()
        if up.status != 200:
            return self._relay(up)
        self._note_via(up)
        try:
            self._stream(up, joined)
        finally:
            up.close()

    def _gone(self) -> bool:
        """True if the phone has hung up (its side of the socket reads as closed)."""
        try:
            ready, _, _ = select.select([self.connection], [], [], 0)
            return bool(ready) and self.connection.recv(1, socket.MSG_PEEK) == b""
        except (OSError, ValueError):
            return True

    def _stream(self, up: upstream.Upstream, joined: bool) -> None:
        srv = self.server
        who = [("X-Mind", up.mind)] if getattr(up, "mind", None) else []  # headers go out once the answerer is chosen
        if joined:
            self._head(200, "application/json", None, who)
        else:
            self._head(200, "text/event-stream; charset=utf-8", None,
                       [("Cache-Control", "no-cache"), ("X-Accel-Buffering", "no")] + who)
        pieces: "queue.Queue" = queue.Queue(maxsize=64)  # bounded: a phone that stops reading must not let it grow
        stop = threading.Event()

        def put(item):
            while not stop.is_set():
                try:
                    pieces.put(item, timeout=0.2)
                    return
                except queue.Full:
                    pass

        def pump():
            try:
                while True:
                    b = up.read(8192)
                    put(("data", b) if b else ("end", b""))
                    if not b:
                        return
            except Exception as e:
                put(("err", type(e).__name__))

        threading.Thread(target=pump, daemon=True).start()
        beat = b" " if joined else b": keep-alive\n\n"  # whitespace is valid before a JSON document
        last_beat = last_gone = time.monotonic()
        buf, skip_blank = b"", False
        events = []
        seen = {"complete": False, "error": None}
        try:
            while True:
                try:
                    kind, b = pieces.get(timeout=srv.poll_s)
                except queue.Empty:
                    kind, b = None, b""
                now = time.monotonic()
                # By elapsed time on every pass, so tokens arriving fast cannot starve either.
                if now - last_gone >= srv.poll_s:
                    last_gone = now
                    if self._gone():
                        self._note = "hangup"
                        return
                if now - last_beat >= srv.keepalive_s:
                    self.wfile.write(beat)
                    last_beat = time.monotonic()
                if kind is None:
                    continue
                if kind == "err":
                    seen["error"] = "the Tiiny's stream broke"
                    break
                end = kind == "end"
                buf += b
                lines = buf.split(b"\n")
                buf = b"" if end else lines.pop()
                if end and lines and lines[-1] == b"":
                    lines.pop()
                out = bytearray()
                for line in lines:
                    text = line.rstrip(b"\r")
                    if text.startswith(b":"):  # the Tiiny's own keep-alive: not words, not forwarded
                        skip_blank = True
                        continue
                    if text == b"" and skip_blank:
                        skip_blank = False
                        continue
                    skip_blank = False
                    _watch(text, seen)
                    if joined:
                        events.append(text)
                    else:
                        out += text + b"\n"
                if out:
                    self.wfile.write(bytes(out))
                    last_beat = time.monotonic()
                if end:
                    break
            if seen["error"] is None and not seen["complete"]:
                seen["error"] = "the answer was cut off"
            if seen["error"]:
                self._note = ("cut off: " if seen["error"].startswith(("the answer", "the Tiiny")) else "upstream error: ") + "stream ended badly"
                message = json.dumps({"error": {"message": seen["error"]}}).encode("utf-8")
                if joined:
                    self.wfile.write(message)
                else:
                    self.wfile.write(b"data: " + message + b"\n\n")
            elif joined:
                self.wfile.write(json.dumps(_join(events)).encode("utf-8"))
        finally:
            stop.set()


def _watch(line: bytes, seen: dict) -> None:
    """Note whether the stream finished properly (a finish_reason or [DONE]) or carried an error of its own."""
    if not line.startswith(b"data:"):
        return
    payload = line[5:].strip()
    if payload == b"[DONE]":
        seen["complete"] = True
        return
    try:
        ev = json.loads(payload)
    except ValueError:
        return
    if not isinstance(ev, dict):
        return
    if ev.get("error"):
        err = ev["error"]
        seen["error"] = (err.get("message") if isinstance(err, dict) else None) or "the Tiiny reported an error"
        seen["complete"] = False
    for ch in ev.get("choices") or []:
        if isinstance(ch, dict) and ch.get("finish_reason"):
            seen["complete"] = True


def _without_identity(data):
    """The device's serial number and PCI address stay home (docs/tiiny-api.md)."""
    if isinstance(data, dict):
        return {k: _without_identity(v) for k, v in data.items()
                if k.lower() not in ("sn", "serial") and "pci" not in k.lower() and "serial" not in k.lower()}
    if isinstance(data, list):
        return [_without_identity(v) for v in data]
    return data


def _join(lines) -> dict:
    """The stream's events as one chat.completion, for a phone that asked for no stream."""
    text, thought, finish, usage, ident, model = [], [], None, None, None, None
    for line in lines:
        if not line.startswith(b"data:"):
            continue
        payload = line[5:].strip()
        if payload in (b"", b"[DONE]"):
            continue
        try:
            ev = json.loads(payload)
        except ValueError:
            continue
        ident = ev.get("id", ident)
        model = ev.get("model", model)
        usage = ev.get("usage") or usage
        for ch in ev.get("choices") or []:
            delta = ch.get("delta") or {}
            if isinstance(delta.get("content"), str):
                text.append(delta["content"])
            if isinstance(delta.get("reasoning_content"), str):
                thought.append(delta["reasoning_content"])
            finish = ch.get("finish_reason") or finish
    message = {"role": "assistant", "content": "".join(text)}
    if thought:
        message["reasoning_content"] = "".join(thought)
    out = {"id": ident, "object": "chat.completion", "model": model,
           "choices": [{"index": 0, "message": message, "finish_reason": finish}]}
    if usage:
        out["usage"] = usage
    return out
