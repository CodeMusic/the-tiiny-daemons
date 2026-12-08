"""A song made by a job: sung words with the creature's own tune behind them, from whichever mind can make it.

Order: a singing mind when the phone sent `sing`; then the Tiiny's music route; then ACE-Step minds (cover mode, the
tune as the source). Nothing is ever started or loaded: a music model that is not ready is simply the next target.
A singing door's reply is the bare voice, passed back as it is (the phone lays it over the melody)."""
from __future__ import annotations

import base64
import binascii
import io
import json
import re
import secrets
import time
import wave
from typing import Optional, Tuple
from urllib.parse import urlsplit

from . import minds, routes, upstream
from .jobs import JobError, Report, Result

TIINY_MUSIC_MODEL = "ACE-Step/AceStep-XL-Turbo"
MAX_LYRICS, MAX_TITLE, MAX_STYLE = 8000, 200, 500
MAX_MELODY = 10 * 1024 * 1024
MAX_SING = 16 * 1024  # the singing door takes no more
MAX_TIMES = 60
MAX_MODEL = 200
_REQUEST = re.compile(r"[0-9a-f]{32}")
MIN_SECONDS, MAX_SECONDS, DEFAULT_SECONDS = 10, 300, 60
MAX_SONG = 128 * 1024 * 1024
MAX_WAIT_S = 20 * 60  # for a mind that works in the background
POLL_S = 2.0
STUMBLES = 10  # looks in a row that may come to nothing, at a song being made, before it is given up
ONE_CALL_S = 30
COVER_STRENGTH = "0.8"


class Song:
    def __init__(self, title: str, style: str, lyrics: str, seconds: int, melody: Optional[bytes], sing: Optional[dict],
                 model: str = TIINY_MUSIC_MODEL, request: str = ""):
        self.model, self.request = model, request
        self.title, self.style, self.lyrics, self.seconds, self.melody, self.sing = title, style, lyrics, seconds, melody, sing


def parse(req) -> Song:
    """A song asked for, or ValueError with a message fit for the phone. Lyrics are required: every song has sung words."""
    if not isinstance(req, dict):
        raise ValueError("send a JSON object")
    lyrics = req.get("lyrics")
    if not isinstance(lyrics, str) or not lyrics.strip():
        raise ValueError("a song needs lyrics")
    if len(lyrics) > MAX_LYRICS:
        raise ValueError("lyrics are too long")
    title, style = req.get("title", ""), req.get("style", "")
    if not isinstance(title, str) or len(title) > MAX_TITLE:
        raise ValueError("title must be text")
    if not isinstance(style, str) or len(style) > MAX_STYLE:
        raise ValueError("style must be text")
    seconds = req.get("seconds", DEFAULT_SECONDS)
    if isinstance(seconds, bool) or not isinstance(seconds, (int, float)) or not MIN_SECONDS <= seconds <= MAX_SECONDS:
        raise ValueError("seconds must be %d to %d" % (MIN_SECONDS, MAX_SECONDS))
    melody = None
    if req.get("melody_b64") is not None:
        try:
            melody = base64.b64decode(req["melody_b64"], validate=True)
        except (binascii.Error, ValueError, TypeError):
            raise ValueError("melody_b64 must be base64")
        if len(melody) > MAX_MELODY or melody[:4] != b"RIFF" or melody[8:12] != b"WAVE":
            raise ValueError("melody_b64 must be a WAV")
        times = req.get("melody_times")
        if times is not None:
            if isinstance(times, bool) or not isinstance(times, int) or not 1 <= times <= MAX_TIMES:
                raise ValueError("melody_times must be 1 to %d" % MAX_TIMES)
            melody = _gone_through(melody, times, int(seconds))
    model = req.get("model", TIINY_MUSIC_MODEL)
    if not isinstance(model, str) or len(model) > MAX_MODEL or not routes.MODEL_ID.fullmatch(model):
        raise ValueError("model must be a model's id")
    request = req.get("request")
    if request is not None and (not isinstance(request, str) or not _REQUEST.fullmatch(request)):
        raise ValueError("request must be 32 hexadecimal digits")
    sing = req.get("sing")
    if sing is not None and (not isinstance(sing, dict) or len(json.dumps(sing)) > MAX_SING):
        raise ValueError("sing must be an object up to 16 KB")
    return Song(title.strip(), style.strip(), lyrics.strip(), int(seconds), melody, sing, model, request or "")


def _gone_through(melody: bytes, times: int, seconds: int) -> bytes:
    """The melody over and over, then silence: just this many seconds. So a phone need send it only once."""
    try:
        with wave.open(io.BytesIO(melody)) as w:
            how, one = w.getparams(), w.readframes(w.getnframes())
    except (wave.Error, EOFError, RuntimeError, ValueError):
        raise ValueError("melody_b64 must be a WAV")
    size = how.nchannels * how.sampwidth
    want = seconds * how.framerate * size
    if not one or not 8000 <= how.framerate or how.sampwidth < 2 or want > MAX_MELODY:
        raise ValueError("melody_b64 must be a WAV")
    with io.BytesIO() as held:
        with wave.open(held, "wb") as w:
            w.setnchannels(how.nchannels)
            w.setsampwidth(how.sampwidth)
            w.setframerate(how.framerate)
            w.writeframes((one * min(times, want // len(one) + 1))[:want].ljust(want, b"\0"))
        return held.getvalue()


class _Failed(Exception):
    """This target could not make the song; the next may."""


class _Stumbled(_Failed):
    """It may be all right in a moment: nothing answered, or not sensibly."""


def _call(target: minds.Target, method: str, path: str, body: Optional[bytes] = None, *, timeout=ONE_CALL_S,
          content_type="application/json", limit=1 << 20, end: Optional[float] = None) -> Tuple[int, str, bytes]:
    """`end`: when it is to be over, if it isn't sooner. Without one, the reply has `timeout` to begin, and again to come in."""
    if end is not None:
        timeout = min(timeout, max(0.01, end - time.monotonic()))
    try:
        up = upstream.ask(target.url, target.key, method, path, body, timeout=timeout, content_type=content_type)
    except upstream.UpstreamError:
        raise _Stumbled("unreachable")
    try:
        return up.status, up.content_type, up.read_all(limit, time.monotonic() + timeout if end is None else end)
    except upstream.UpstreamError:
        raise _Stumbled("broke")
    finally:
        up.close()


def _json(raw: bytes):
    try:
        return json.loads(raw)
    except ValueError:
        raise _Stumbled("unreadable")


def _fine(status: int) -> None:
    if status >= 500 or status in (408, 425, 429):
        raise _Stumbled("not now")
    if status != 200:
        raise _Failed("refused")


class Slow(_Failed):
    """It was still not made when the time was up."""


def follow(look, end: float, poll_s: float):
    """What look() comes back with, looking again while that is None, until the time `end`. What takes minutes to make is not
    lost to a bad moment."""
    stumbles = 0
    while time.monotonic() < end:
        try:
            got = look()
            stumbles = 0
        except _Stumbled:
            got, stumbles = None, stumbles + 1
            if stumbles >= STUMBLES:
                raise
        if got is not None:
            return got
        time.sleep(poll_s)
    raise Slow("slow")


def _follow(look):
    return follow(look, time.monotonic() + MAX_WAIT_S, POLL_S)


def _fetch(target: minds.Target, path: str, timeout: int):
    """(content type, bytes) of a song that is made."""
    end = time.monotonic() + MAX_WAIT_S

    def look():
        status, ctype, data = _call(target, "GET", path, timeout=timeout, limit=MAX_SONG, end=end)
        _fine(status)
        if not data:
            raise _Stumbled("empty")
        return ctype, data
    return follow(look, end, POLL_S)


def _mime(ctype: str, fallback: str) -> str:
    kind = ctype.split(";")[0].strip().lower()
    return kind if re.fullmatch(r"audio/[a-z0-9.+-]{1,30}", kind) else fallback


def _prefix(target: minds.Target) -> str:
    return urlsplit(target.url).path.rstrip("/")


# ---- the Tiiny's own music route ----
def _tiiny(target: minds.Target, song: Song, report: Report) -> Tuple[bytes, str, str]:
    config = {"lyrics": song.lyrics, "caption": song.style, "seconds_total": song.seconds}
    if song.melody:
        config["reference_audio_base64"] = base64.b64encode(song.melody).decode("ascii")
    body = json.dumps({"model": song.model, "config": config}).encode("utf-8")
    status, ctype, data = _call(target, "POST", routes.upstream_path(routes.Route("chat", "music")), body,
                                timeout=MAX_WAIT_S, limit=MAX_SONG)
    if status != 200 or data[:4] != b"RIFF":  # 503 is "no music model is running": not ours to start
        raise _Failed("refused")
    return data, "audio/wav", "song"


# ---- ACE-Step's own API: cover mode with the tune as the source ----
def _multipart(fields: dict, files: dict) -> Tuple[bytes, str]:
    edge = "----tiiny" + secrets.token_hex(12)
    out = bytearray()
    for k, v in fields.items():
        out += ('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (edge, k, v)).encode("utf-8")
    for k, (name, data) in files.items():
        out += ('--%s\r\nContent-Disposition: form-data; name="%s"; filename="%s"\r\n'
                'Content-Type: audio/wav\r\n\r\n' % (edge, k, name)).encode("utf-8") + data + b"\r\n"
    out += ("--%s--\r\n" % edge).encode("ascii")
    return bytes(out), "multipart/form-data; boundary=" + edge


def _acestep(target: minds.Target, song: Song, report: Report) -> Tuple[bytes, str, str]:
    fields = {"task_type": "cover" if song.melody else "text2music", "prompt": song.style, "lyrics": song.lyrics,
              "audio_duration": song.seconds, "audio_format": "wav"}  # it answers mp3 unless asked
    files = {}
    if song.melody:
        fields["audio_cover_strength"] = COVER_STRENGTH
        files["src_audio"] = ("melody.wav", song.melody)
    body, ctype = _multipart(fields, files)
    status, _, raw = _call(target, "POST", _prefix(target) + "/release_task", body, content_type=ctype)
    if status != 200:
        raise _Failed("refused")
    try:
        task = _json(raw)["data"]["task_id"]
    except (KeyError, TypeError):
        raise _Failed("unreadable")

    def look():
        status, _, raw = _call(target, "POST", _prefix(target) + "/query_result",
                               json.dumps({"task_id_list": [task]}).encode("utf-8"))
        _fine(status)
        try:
            row = _json(raw)["data"][0]
            state = row["status"]
            if state == 0:
                return None
            if state != 1:
                raise _Failed("failed")
            path = _json(row["result"].encode("utf-8"))[0]["file"]
        except (KeyError, IndexError, TypeError, AttributeError):
            raise _Stumbled("unreadable")
        if not isinstance(path, str) or not path.startswith("/v1/audio"):
            raise _Failed("unreadable")
        return path

    ctype, data = _fetch(target, _prefix(target) + _follow(look), 300)
    return data, _mime(ctype, "audio/wav"), "song"


# ---- the singing door (:4003 in the companion): the voice alone ----
def _singing(target: minds.Target, song: Song, report: Report) -> Tuple[bytes, str, str]:
    base = _prefix(target) + "/v1/sing"
    status, _, raw = _call(target, "POST", base + "/make", json.dumps(song.sing).encode("utf-8"))
    if status not in (200, 202):
        raise _Failed("refused")
    try:
        job = _json(raw)["job"]
        if not isinstance(job, str) or not job.isalnum():
            raise TypeError
    except (KeyError, TypeError):
        raise _Failed("unreadable")

    def look():
        status, _, raw = _call(target, "GET", "%s/job/%s" % (base, job))
        _fine(status)
        row = _json(raw)
        state = row.get("state") if isinstance(row, dict) else None
        if state == "failed":
            raise _Failed("failed")
        return True if state == "done" else None

    try:
        _follow(look)
        ctype, data = _fetch(target, "%s/file/%s.m4a" % (base, job), 120)
    finally:
        try:
            _call(target, "DELETE", "%s/file/%s" % (base, job))  # nothing is kept there
        except _Failed:
            pass
    return data, _mime(ctype, "audio/mp4"), "voice"


_SUFFIX = {"audio/wav": ".wav", "audio/mpeg": ".mp3", "audio/flac": ".flac", "audio/ogg": ".ogg", "audio/mp4": ".m4a"}
_MAKERS = {"tiiny": _tiiny, "acestep": _acestep, "singing": _singing}


def make(config, health: minds.Health, song: Song, allow: str, report: Report) -> Result:
    """The job's work: try each song maker in order until one makes it. Text is 'voice' for a bare voice, else 'song'."""
    targets = [t for t in minds.chain(config, "music", allow) if t.kind != "singing" or song.sing]
    for i, t in enumerate(targets):
        report(progress=i / (len(targets) + 1), by=t.name)
        try:
            data, mime, what = _MAKERS[t.kind](t, song, report)
        except _Failed:
            continue
        path = report.new_file(_SUFFIX.get(mime, ".audio"))
        with open(path, "wb") as f:
            f.write(data)
        health.reached(t.name)
        return Result(text=what, path=path, mime=mime, by=t.name)
    raise JobError("no mind could make the song")
