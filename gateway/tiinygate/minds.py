"""The owner's minds: the Tiiny first, and when it is refused, away or silent, the others (docs: design 'When the Tiiny is away').

chain() says who may be asked for a task, run() asks them in turn for one chat and hands back the one that answered.
Nothing here is started, loaded or downloaded anywhere; a mind that is not ready only means the next one."""
from __future__ import annotations

import json
import queue
import re
import socket
import threading
import time
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple
from urllib.parse import urlsplit

from . import routes, upstream
from .config import Config, Mind

FIRST_BYTE_S = 20  # a target that has said nothing (no words) in this long is left
CHOOSE_BUDGET_S = 60  # all the leaving together: a phone's tunnel may cut a request silent for 125 s
COMMIT_S = 3.0  # the last one left (or one out of time) gets this long to answer; if still pending it is committed to
WAIT_ON_S = 300  # a committed target may take this long to answer at all, and to send its next bytes
READ_S = WAIT_ON_S
TASKS = ("think", "quick", "speak")
ALLOWS = ("tiiny", "home", "world")
RETRY_STATUS = (401, 403, 404, 408, 429)  # and every 5xx: refused for load, for absence, or for the gateway's own key
KEEP_FIELDS = ("messages", "temperature", "top_p", "max_tokens", "max_completion_tokens", "stop", "presence_penalty",
               "frequency_penalty", "seed", "tools", "tool_choice", "response_format", "stream_options")
SPEECH_S = 300  # the speech route's own limit: how long the last one left may take to begin its audio
DEFAULT_VOICE = "alloy"
STANDARD_VOICES = ("alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse")
MAX_BEFORE_WORDS = 4 * 1024 * 1024
RECENT_S = 600
CHECK_CACHE_S = 15
STATUS_TOTAL_S = 2.8
STATUS_ONE_S = 2.0
LOADED_KEEP_S = 10  # how long the loaded model is remembered
LOADED_MAX = 1024 * 1024


class Cancelled(Exception):
    """The phone hung up while the gateway was still choosing."""


class NoModel(Exception):
    """No chat model is loaded on the Tiiny."""


@dataclass(frozen=True)
class Target:
    name: str  # "tiiny", or the mind's own name
    kind: str  # "tiiny" | "openai" | "acestep" | "singing"
    url: str
    key: str = field(repr=False)  # never shown by a log line or a traceback
    model: str = ""  # the mind's own model id for the task; "" for the Tiiny, which is asked with the phone's


def clean_allow(value) -> str:
    v = value.strip().lower() if isinstance(value, str) else ""
    return v if v in ALLOWS else "home"


def clean_task(value, music: bool = False) -> str:
    v = value.strip().lower() if isinstance(value, str) else ""
    return v if v in TASKS or (music and v == "music") else "think"


def public_name(name: str) -> str:
    """A name fit for a header and a log line: printable ASCII only."""
    return re.sub(r"[^\x20-\x7e]", "?", name).strip()[:60] or "?"


def _allowed(mind: Mind, allow: str) -> bool:
    return allow == "world" or (allow == "home" and not mind.leaves_home)


def chain(config: Config, task: str, allow: str) -> List[Target]:
    """Who may be asked for this task, in order. 'tiiny' allows the Tiiny only, 'home' the minds that stay home too,
    'world' all; an unknown allow is 'home' and an unknown task is 'think'. A mind with no model id for a chat task
    is not in its chain. For 'music': singing minds, then the Tiiny, then ACE-Step minds (a song picks among them)."""
    allow, task = clean_allow(allow), clean_task(task, music=True)
    tiiny = Target("tiiny", "tiiny", config.tiiny_url, config.tiiny_key)
    usable = [m for m in config.minds if _allowed(m, allow)] if allow != "tiiny" else []
    if task == "music":
        return ([Target(m.name, m.kind, m.url, m.key) for m in usable if m.kind == "singing"] + [tiiny]
                + [Target(m.name, m.kind, m.url, m.key) for m in usable if m.kind == "acestep"])
    return [tiiny] + [Target(m.name, "openai", m.url, m.key, getattr(m, task)) for m in usable
                      if m.kind == "openai" and getattr(m, task)]


def base_path(url: str, tail: str) -> str:
    """tail under the mind's own base: 'http://h/v1' and 'http://h' both reach /v1/<tail>."""
    prefix = urlsplit(url).path.rstrip("/")
    return prefix + ("/" if prefix.endswith("/v1") else "/v1/") + tail


def chat_path(target: Target) -> str:
    if target.kind == "tiiny":
        return routes.upstream_path(routes.Route("chat", "chat"))
    return base_path(target.url, "chat/completions")


def request_for(target: Target, request: dict) -> bytes:
    """The Tiiny gets the request as the phone made it (with a model: Loaded). Another mind gets only the ordinary OpenAI fields, its own model."""
    if target.kind == "tiiny":
        return json.dumps(request).encode("utf-8")
    out = {k: request[k] for k in KEEP_FIELDS if k in request}
    out["model"], out["stream"] = target.model, True
    return json.dumps(out).encode("utf-8")


def speech_path(target: Target) -> str:
    if target.kind == "tiiny":
        return routes.upstream_path(routes.Route("chat", "speech"))
    return base_path(target.url, "audio/speech")


def speech_body(target: Target, request: dict) -> bytes:
    """The Tiiny gets the request as the phone made it. Another mind gets its own speak model, the text, and only the
    ordinary fields: the Tiiny's voice recipe (`instructions`) and its voice names are the Tiiny's own, so `voice`
    is the phone's only when it is one of OpenAI's standard names, else DEFAULT_VOICE (OpenAI's speech API requires
    one), and `instructions` never."""
    if target.kind == "tiiny":
        return json.dumps(request).encode("utf-8")
    out = {"model": target.model}
    for k in ("input", "response_format", "speed"):
        if k in request:
            out[k] = request[k]
    out["voice"] = request["voice"] if request.get("voice") in STANDARD_VOICES else DEFAULT_VOICE
    return json.dumps(out).encode("utf-8")


class Scan:
    """Reads a chat stream as it arrives and says when it has begun: 'words' or 'error', else None (keep-alives,
    role-only and empty deltas are nothing yet). A complete answer with no text in it is an answer too."""

    def __init__(self):
        self._buf = b""

    def feed(self, data: bytes) -> Optional[str]:
        self._buf += data
        lines = self._buf.split(b"\n")
        self._buf = lines.pop()[-65536:]
        for line in lines:
            verdict = self._line(line.rstrip(b"\r"))
            if verdict:
                return verdict
        return None

    @staticmethod
    def _line(line: bytes) -> Optional[str]:
        if not line.startswith(b"data:"):
            return None
        payload = line[5:].strip()
        if payload == b"[DONE]":
            return "words"
        try:
            ev = json.loads(payload)
        except ValueError:
            return None
        if not isinstance(ev, dict):
            return None
        if ev.get("error"):
            return "error"
        for ch in ev.get("choices") or []:
            if not isinstance(ch, dict):
                continue
            delta = ch.get("delta") if isinstance(ch.get("delta"), dict) else {}
            for k in ("content", "reasoning_content", "reasoning"):  # thinking text counts: the model is alive
                if isinstance(delta.get(k), str) and delta[k]:
                    return "words"
            if delta.get("tool_calls") or delta.get("function_call") or ch.get("finish_reason"):
                return "words"
        return None


class Loaded:
    """The chat model loaded on the Tiiny, for a request that names none (the Tiiny refuses those: 400, "model: Field
    required"). Only ever looked for: nothing is started or loaded."""

    def __init__(self, keep_s: float = LOADED_KEEP_S, now: Callable[[], float] = time.monotonic):
        self.keep_s, self._now = keep_s, now
        self._known: Optional[Tuple[str, str, float]] = None  # the Tiiny's address, the model, and when it was seen

    def forget(self) -> None:
        self._known = None

    def model(self, target: Target, timeout: float, opened=None) -> str:
        """Its id. NoModel if there is none, UpstreamError if the Tiiny does not say."""
        known = self._known
        if known and known[0] == target.url and self._now() - known[2] < self.keep_s:
            return known[1]
        up = upstream.ask(target.url, target.key, "GET", routes.upstream_path(routes.Route("chat", "loaded")),
                          timeout=timeout, opened=opened)
        try:
            if up.status != 200:
                raise NoModel()
            found = json.loads(up.read_all(LOADED_MAX))
        except (ValueError, RecursionError):
            raise NoModel()
        finally:
            up.close()
        rows = found.get("data") if isinstance(found, dict) else None
        for row in rows if isinstance(rows, list) else []:
            ident = row.get("id") if isinstance(row, dict) else None
            if isinstance(ident, str) and ident and row.get("supports_chat") is not False:
                self._known = (target.url, ident, self._now())
                return ident
        raise NoModel()


class Stream:
    """What run() hands back: the answer as the server reads it (status, content type, read, close), plus who made it."""

    def __init__(self, status: int, content_type: str, length: Optional[int], mind: str, up=None, head: bytes = b"",
                 tried=()):
        self.status, self.content_type, self.length, self.mind = status, content_type, length, mind
        self.tried = list(tried)  # "name:why" of each one left before this
        self._up, self._head = up, head

    def read(self, n: int = 65536) -> bytes:
        if self._head:
            out, self._head = self._head[:n], self._head[n:]
            return out
        return self._up.read(n) if self._up is not None else b""

    def read_all(self, limit: int = 64 * 1024 * 1024) -> bytes:
        out = bytearray()
        while True:
            b = self.read()
            if not b:
                return bytes(out)
            out += b
            if len(out) > limit:
                raise upstream.UpstreamError("reply too large")

    def close(self) -> None:
        if self._up is not None:
            self._up.close()


class PendingStream(Stream):
    """A target committed to before its answer began: the phone already has its headers (and the gateway's own
    keep-alives), and what the target then does is told in the stream, a refusal as an error event."""

    def __init__(self, attempt, mind: str, tried=()):
        super().__init__(200, "text/event-stream; charset=utf-8", None, mind, tried=tried)
        self._attempt, self._resolved, self._closed = attempt, False, threading.Event()
        self.on_answered: Optional[Callable[[], None]] = None  # called once, when it turns out to have answered

    def read(self, n: int = 65536) -> bytes:
        while not self._resolved:
            if self._closed.is_set():
                return b""
            try:
                item = self._attempt.results.get(timeout=0.2)
            except queue.Empty:
                continue
            self._resolved = True
            if item[0] in ("open", "words"):
                self._up, self._head = item[1], item[2]
                if self.on_answered is not None:
                    self.on_answered()
                if self._closed.is_set():
                    self._up.close()
            else:
                if item[0] == "status":
                    code = item[1].status
                    item[1].close()
                    said = "the %s answered %d" % (self.mind, code)
                else:
                    said = "the %s did not answer" % self.mind
                self._head = b"data: " + json.dumps({"error": {"message": said}}).encode("utf-8") + b"\n\n"
        return super().read(n)

    def close(self) -> None:
        self._closed.set()
        late = self._attempt.abandon()
        if late and len(late) > 1 and hasattr(late[1], "close"):
            late[1].close()
        super().close()


class _Attempt:
    """One target, asked on a thread of its own so that the gateway can go on keeping time (and be hung up on)."""

    def __init__(self, target: Target, request: dict, connect_s: float, read_s: float, final: bool, speech: bool,
                 loaded: Loaded):
        self.target, self.final, self._read_s, self._speech, self._loaded = target, final, read_s, speech, loaded
        self.results: "queue.Queue" = queue.Queue()
        self._lock = threading.Lock()
        self._abandoned = False
        self._up = None
        self._sock = None  # known before the reply's headers are, so an answer still awaited can be cut off
        threading.Thread(target=self._go, args=(request, connect_s), daemon=True).start()

    def _deliver(self, item) -> None:
        with self._lock:
            if not self._abandoned:
                self.results.put(item)
                return
        if len(item) > 1 and hasattr(item[1], "close"):
            item[1].close()

    def _opened(self, sock) -> None:
        with self._lock:
            self._sock = sock
            if self._abandoned:
                self._cut(sock)

    @staticmethod
    def _cut(sock) -> None:
        try:
            sock.shutdown(socket.SHUT_RDWR)
        except (OSError, AttributeError):
            pass

    def _go(self, request: dict, connect_s: float) -> None:
        t = self.target
        try:
            if t.kind == "tiiny" and not self._speech and not request.get("model"):
                request = dict(request, model=self._loaded.model(t, min(connect_s, FIRST_BYTE_S), self._opened))
                with self._lock:
                    if self._abandoned:
                        return
            body = speech_body(t, request) if self._speech else request_for(t, request)
            up = upstream.ask(t.url, t.key, "POST", speech_path(t) if self._speech else chat_path(t), body,
                              timeout=connect_s, opened=self._opened)
        except NoModel:
            return self._deliver(("fail", "nomodel"))
        except Exception:  # whatever went wrong, the text of it stays here: it may hold the key
            return self._deliver(("fail", "unreachable"))
        with self._lock:
            if self._abandoned:
                up.close()
                return
            self._up = up
        try:
            self._watch(up)
        except Exception:
            up.close()
            self._deliver(("fail", "broke"))

    def _watch(self, up) -> None:
        if up.status != 200:
            return self._deliver(("status", up))
        if not self._speech and "event-stream" not in up.content_type.lower():  # a plain JSON answer to a stream request: not taken
            up.close()
            return self._deliver(("fail", "notstream"))
        if self.final:  # nobody is left to fall back to: the answer is this one's, words or not
            up.set_timeout(self._read_s)
            return self._deliver(("open", up, b""))
        scan, seen = Scan(), b""
        while True:
            try:
                piece = up.read(8192)
            except upstream.UpstreamError:
                up.close()
                return self._deliver(("fail", "broke"))
            if not piece:
                up.close()
                return self._deliver(("fail", "ended"))
            seen += piece
            verdict = "words" if self._speech else scan.feed(piece)  # for speech the first audio byte is the start
            if verdict == "words":
                up.set_timeout(self._read_s)
                return self._deliver(("words", up, seen))
            if verdict == "error" or len(seen) > MAX_BEFORE_WORDS:
                up.close()
                return self._deliver(("fail", "error"))

    def abandon(self):
        """Give up on this target and close its connection; whatever it delivered at the last moment is returned."""
        with self._lock:
            try:
                item = self.results.get_nowait()
            except queue.Empty:
                item = None
                self._abandoned = True
            up, sock = self._up, self._sock
        if item is None:
            if up is not None:
                up.close()
            elif sock is not None:
                self._cut(sock)
        return item

    def wait(self, seconds: float, gone: Optional[Callable[[], bool]]):
        """The result within seconds, or None (nothing yet: the caller abandons or commits); Cancelled if the phone
        hung up, after abandoning."""
        end = time.monotonic() + seconds
        while True:
            left = end - time.monotonic()
            try:
                return self.results.get(timeout=max(0.0, min(0.1, left)))
            except queue.Empty:
                pass
            if gone is not None and gone():
                late = self.abandon()
                if late and len(late) > 1 and hasattr(late[1], "close"):
                    late[1].close()
                raise Cancelled()
            if left <= 0:
                return None


def _answer_of(up, mind: str, tried) -> Stream:
    """A refusal, read in full (they are small) so that its connection is not held while the others are tried."""
    try:
        body = up.read_all(65536)
    except upstream.UpstreamError:
        body = b""
    finally:
        up.close()
    return Stream(up.status, up.content_type, len(body), mind, head=body, tried=tried)


def run(targets: List[Target], request: dict, first_byte_s: float = FIRST_BYTE_S, *,
        gone: Optional[Callable[[], bool]] = None, budget_s: float = CHOOSE_BUDGET_S,
        final_s: float = WAIT_ON_S, read_s: float = WAIT_ON_S, speech: bool = False,
        commit_s: float = COMMIT_S, loaded: Optional[Loaded] = None) -> Tuple[Target, Stream]:
    """Ask the targets in turn for one chat; return (the one that answered, its stream). The answerer is the first to
    send words, and once words have begun nobody else is asked. Refused, unreachable or silent for first_byte_s
    (no words: keep-alives and role-only chunks are not words) goes on to the next, closing the one left.

    One deadline, budget_s, covers all the leaving. A target that is the last in the list, or that starts when too
    little of the budget is left for a full turn, is committed to: it gets commit_s to answer, and a refusal or a
    failure in that time still goes on to the next (a retryable refusal is returned only from the truly last one).
    If it is still pending after commit_s the chat commits to it: a PendingStream, whose headers go out at once with
    its name, with the gateway's keep-alives after, and what it does later (even a refusal) told in the stream; it may
    take up to final_s to answer and read_s between bytes. So the phone's first byte is never more than about
    budget_s + commit_s away. A speech request cannot be kept alive that way: its last target is waited on for final_s,
    and a target that starts out of time (and is not last) is skipped.

    A chat that names no model is asked of the Tiiny with the one loaded there; with none loaded, it goes on to the next.

    If everyone fails, the last refusal that had an answer is returned (to be relayed), else UpstreamError. Raises
    Cancelled if gone() says the phone has hung up. With speech=True the first audio byte is the start, and the
    answer keeps the mind's own length and content type."""
    begin = time.monotonic()
    deadline = begin + budget_s
    loaded = loaded or Loaded()
    tried: List[str] = []
    held: Optional[Tuple[Target, Stream]] = None
    for i, t in enumerate(targets):
        last = i == len(targets) - 1
        out_of_time = i > 0 and time.monotonic() + first_byte_s > deadline
        name = public_name(t.name)
        if speech and out_of_time and not last:
            tried.append("%s:skipped" % name)
            continue
        committing = last or out_of_time
        wait_s = (final_s if speech else commit_s) if committing else first_byte_s
        attempt = _Attempt(t, request, final_s if committing else first_byte_s, read_s, committing, speech, loaded)
        item = attempt.wait(wait_s, gone)
        if item is None:
            if committing and not speech:
                return t, PendingStream(attempt, name, tried)
            item = attempt.abandon()  # silent for its whole turn: cut off (an answer that came at the last moment is kept)
        kind = item[0] if item else "silent"
        if kind in ("words", "open"):
            return t, Stream(200, item[1].content_type, item[1].length if speech else None, name, up=item[1],
                             head=item[2], tried=tried)
        if kind == "status":
            if t.kind == "tiiny":
                loaded.forget()  # it may be because another model is loaded now
            answer = _answer_of(item[1], name, tried)
            code = answer.status
            # a mind that was sent a speech body the gateway rewrote may be refusing the rewrite, not the request
            retry = code in RETRY_STATUS or code >= 500 or (speech and t.kind != "tiiny" and code in (400, 422))
            if last or not retry:
                return t, answer  # nobody left, or the request's own fault: what it said is the answer
            held = (t, answer)
            tried.append("%s:refused" % name)
        else:
            tried.append("%s:%s" % (name, item[1] if item else "silent"))
    if held is not None:
        held[1].tried = tried
        return held
    raise upstream.UpstreamError("nobody answered")


# ---- who is well: a quick check, or a recent answer ----
def quick_check(mind: Mind, timeout: float = STATUS_ONE_S) -> bool:
    """Did the mind answer a cheap question? Not a model run: its model list, or its own /health."""
    path = base_path(mind.url, "models") if mind.kind == "openai" else urlsplit(mind.url).path.rstrip("/") + "/health"
    try:
        up = upstream.ask(mind.url, mind.key, "GET", path, timeout=timeout)
    except upstream.UpstreamError:
        return False
    try:
        return 200 <= up.status < 300
    finally:
        up.close()


def probe_all(probes: Dict, total_s: float = STATUS_TOTAL_S) -> Dict:
    """Run each probe on its own thread and take what has come in by total_s; a probe not back is False."""
    out: Dict = {}

    def one(key, fn):
        try:
            out[key] = bool(fn())
        except Exception:
            out[key] = False

    threads = [threading.Thread(target=one, args=(k, fn), daemon=True) for k, fn in probes.items()]
    for th in threads:
        th.start()
    end = time.monotonic() + total_s
    for th in threads:
        th.join(max(0.0, end - time.monotonic()))
    return {k: out.get(k, False) for k in probes}


class Health:
    def __init__(self, now: Callable[[], float] = time.monotonic, recent_s: float = RECENT_S,
                 cache_s: float = CHECK_CACHE_S):
        self.now, self.recent_s, self.cache_s = now, recent_s, cache_s
        self._lock = threading.Lock()
        self._reached: Dict[str, float] = {}
        self._checked: Dict[Tuple[str, str], Tuple[bool, float]] = {}

    def reached(self, name: str) -> None:
        with self._lock:
            self._reached[name] = self.now()

    def recent(self, name: str) -> bool:
        with self._lock:
            at = self._reached.get(name)
        return at is not None and self.now() - at < self.recent_s

    def status(self, config: Config, tiiny_probe: Callable[[], bool], total_s: float = STATUS_TOTAL_S):
        """(is the Tiiny up, [ok for each mind]) in about total_s at most: a check answered, or an answer recently given."""
        probes = {"tiiny": tiiny_probe}
        with self._lock:
            for i, m in enumerate(config.minds):
                hit = self._checked.get((m.name, m.url))
                if hit is None or self.now() - hit[1] >= self.cache_s:
                    probes[i] = (lambda m=m: quick_check(m))
        got = probe_all(probes, total_s)
        with self._lock:
            for i, m in enumerate(config.minds):
                if i in got:
                    self._checked[(m.name, m.url)] = (got[i], self.now())
            checked = [self._checked.get((m.name, m.url), (False, 0))[0] for m in config.minds]
        return got["tiiny"], [ok or self.recent(m.name) for ok, m in zip(checked, config.minds)]
