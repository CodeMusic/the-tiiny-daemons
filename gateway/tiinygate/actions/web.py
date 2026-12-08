"""Call a web address (n8n, a webhook, something on the home network): the message goes in the body of a POST, as JSON."""
from __future__ import annotations

import codecs
import http.client
import json
import re
import ssl
import threading
from urllib.parse import urlsplit

from ..jobs import JobError, Result
from . import MEDIA, Action, Field

CONNECT_S = 10
LIMIT_S = 180  # for the whole of it
MAX_WORDS_BYTES = 1024 * 1024
MAX_FILE_BYTES = 64 * 1024 * 1024
_SUFFIX = {"image/jpg": ".jpg", "audio/mp3": ".mp3", "audio/x-wav": ".wav", "audio/wave": ".wav"}
_SUFFIX.update((mime, ext) for ext, mime in reversed(list(MEDIA.items())))


def web_address(text: str):
    """The address in parts, or ValueError with a sentence."""
    try:
        parts = urlsplit(text)
        ok = parts.scheme in ("http", "https") and bool(parts.hostname) and (parts.port is None or parts.port > 0)
    except ValueError:
        ok = False
    if not ok or not re.fullmatch(r"[!-~]+", text):
        raise ValueError("That is not a web address I can use. It should start with http:// or https:// and have no spaces.")
    if "@" in parts.netloc:
        raise ValueError("Leave the name and password out of the address.")
    return parts


class CallWeb(Action):
    name = "web"
    title = "Call a web address"
    fields = [Field("address", "Which address?", "text", help="Such as an n8n webhook. The message is sent to it, so use one you trust.")]

    def check(self, fields):
        out = super().check(fields)
        web_address(out["address"])
        return out

    def run(self, fields, message, rest, daemon, report) -> Result:
        try:
            parts = web_address(fields.get("address", ""))
        except ValueError:
            raise JobError("that command's web address can't be used") from None
        body = json.dumps({"text": message, "rest": rest, "daemon": daemon}).encode("ascii")
        path = (parts.path or "/") + ("?" + parts.query if parts.query else "")
        kind = http.client.HTTPSConnection if parts.scheme == "https" else http.client.HTTPConnection
        more = {"context": ssl.create_default_context()} if parts.scheme == "https" else {}
        conn = kind(parts.hostname, parts.port, timeout=min(CONNECT_S, LIMIT_S), **more)
        late = threading.Event()
        timer = None
        try:
            conn.connect()
            sock = conn.sock
            sock.settimeout(LIMIT_S)

            def stop():  # whatever it is in the middle of, even an answer that trickles
                late.set()
                try:
                    sock.shutdown(2)
                except OSError:
                    pass
            timer = threading.Timer(LIMIT_S, stop)
            timer.daemon = True
            timer.start()
            conn.request("POST", path, body, {"Content-Type": "application/json", "Accept-Encoding": "identity",
                                              "User-Agent": "tiiny-daemons", "Connection": "close"})
            result = _read(conn.getresponse(), report)
            if late.is_set():  # cut off by us, however whole it looked
                raise JobError("the web address took too long to answer")
            return result
        except (OSError, http.client.HTTPException, ValueError):  # never their text: it can hold the address
            raise JobError("the web address took too long to answer" if late.is_set() else "the web address did not answer") from None
        except JobError:
            if late.is_set():
                raise JobError("the web address took too long to answer") from None
            raise
        finally:
            if timer is not None:
                timer.cancel()
            conn.close()


def _read(resp, report) -> Result:
    if 300 <= resp.status < 400:  # not followed, so nothing is ever sent anywhere the owner did not type
        raise JobError("the web address sent us on to another one; put that one in the command instead")
    if not 200 <= resp.status < 300:
        raise JobError("the web address answered with a problem (code %d)" % resp.status)
    if (resp.getheader("Content-Encoding") or "identity").lower() != "identity":
        raise JobError("the web address answered in a way I can't read")
    kind = resp.headers.get_content_type() if resp.getheader("Content-Type") else ""
    if kind in _SUFFIX:
        path = report.new_file(_SUFFIX[kind])
        with open(path, "wb") as f:
            _copy(resp, f.write, MAX_FILE_BYTES)
        return Result(path=path, mime=MEDIA[_SUFFIX[kind]])
    data = bytearray()
    _copy(resp, data.extend, MAX_WORDS_BYTES)
    if kind == "application/json":
        return Result(text=_words_in(bytes(data)) or "Done.")
    if kind == "text/plain":
        return Result(text=_decode(bytes(data), resp.headers.get_content_charset()).strip() or "Done.")
    if kind and not kind.startswith("text/"):
        raise JobError("the web address sent back a kind of file the app can't show")
    return Result(text="Done.")


def _copy(resp, put, limit: int) -> None:
    got = 0
    while True:
        piece = resp.read(65536)
        if not piece:
            break
        got += len(piece)
        if got > limit:
            raise JobError("what the web address sent back is too big")
        put(piece)
    if resp.length:  # it promised more
        raise JobError("the web address's answer was cut off")


def _decode(data: bytes, charset) -> str:
    try:
        return data.decode(codecs.lookup(charset or "utf-8").name, "replace")
    except (LookupError, ValueError):  # no such charset, or not one for text
        return data.decode("utf-8", "replace")


def _words_in(data: bytes) -> str:
    """The words in a JSON answer: a string, or a text, message or output (n8n's names for it), alone or first in a list."""
    try:
        got = json.loads(data)
    except (ValueError, RecursionError):
        return ""
    if isinstance(got, list) and got:
        got = got[0]
    if isinstance(got, dict):
        got = next((got[k] for k in ("text", "message", "output") if isinstance(got.get(k), str)), "")
    return got.strip() if isinstance(got, str) else ""
