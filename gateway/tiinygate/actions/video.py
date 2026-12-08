"""Make a video on the Tiiny, of what the person asked for, with the video model that is loaded. None is ever loaded here.

The Tiiny's documents name the calls: POST /v1/videos, GET /v1/videos/<id> until it is made, GET .../content for the file, which
the Tiiny keeps only a while. What is in them is not recorded from a real one (docs/tiiny-api.md)."""
from __future__ import annotations

import json
import re
import time

from .. import minds, routes, songs
from ..jobs import JobError, Result
from . import Action

POLL_S = 5.0
WHOLE_S = 3600
MAX_VIDEO = 128 * 1024 * 1024
MAX_PROMPT = 2000
SIZE, SECONDS = "832x480", "4"  # one that the models known can do, in minutes
_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}")
NONE_LOADED = "no video model is loaded on your Tiiny"
GONE = "the video was gone from your Tiiny before it could be fetched"
AWAY = "your Tiiny did not answer"


class MakeVideo(Action):
    name = "video"
    title = "Make a video on the Tiiny"
    queue = "video"
    experimental = True

    def run(self, fields, message, rest, daemon, report) -> Result:
        if not rest:
            raise JobError("say what the video is to be of, after the command's words")
        tiiny = minds.Target("tiiny", "tiiny", self.config.tiiny_url, self.config.tiiny_key)
        report(by="tiiny")
        try:
            path = _path(_begin(tiiny, _loaded(tiiny), rest[:MAX_PROMPT]))
            end = time.monotonic() + WHOLE_S
            _follow(lambda: _look(tiiny, path, report), end)
            data = _follow(lambda: _content(tiiny, path + "/content", end), end)  # at once: it is not kept for long
        except songs._Failed:
            raise JobError(AWAY) from None
        if data[4:8] != b"ftyp":
            raise JobError("what your Tiiny made is not a video")
        out = report.new_file(".mp4")
        with open(out, "wb") as f:
            f.write(data)
        return Result(path=out, mime="video/mp4", by="tiiny")


def _object(raw: bytes) -> dict:
    got = songs._json(raw)
    if not isinstance(got, dict):
        raise songs._Stumbled("unreadable")
    return got


def _path(ident) -> str:
    if not isinstance(ident, str) or not _ID.fullmatch(ident):
        raise JobError("your Tiiny's answer could not be read")
    return routes.upstream_path(routes.Route("chat", "videos")) + "/" + ident


def _loaded(tiiny) -> str:
    status, _, raw = songs._call(tiiny, "GET", routes.upstream_path(routes.Route("chat", "models")), limit=8 << 20)
    songs._fine(status)
    rows = _object(raw).get("data")
    for m in rows if isinstance(rows, list) else []:
        if isinstance(m, dict) and m.get("type") == "Text-to-Video" and m.get("status") == "running" and isinstance(m.get("id"), str):
            return m["id"]
    raise JobError(NONE_LOADED)


def _begin(tiiny, model: str, prompt: str):
    """Asks for it, once: its id. A reply that is lost is not asked for again, or there might be two."""
    body = json.dumps({"model": model, "prompt": prompt, "size": SIZE, "seconds": SECONDS}).encode("ascii")
    status, _, raw = songs._call(tiiny, "POST", routes.upstream_path(routes.Route("chat", "videos")), body)
    if status == 503:
        raise JobError(NONE_LOADED)
    if status not in (200, 201, 202):
        raise JobError("your Tiiny would not make that video (code %d)" % status)
    return _object(raw).get("id")


def _look(tiiny, path: str, report):
    status, _, raw = songs._call(tiiny, "GET", path)
    if status in (404, 410):
        raise JobError(GONE)
    songs._fine(status)
    row = _object(raw)
    state, progress = row.get("status"), row.get("progress")
    if state == "expired":
        raise JobError(GONE)
    if state in ("failed", "cancelled"):
        raise JobError("your Tiiny could not make the video")
    if isinstance(progress, (int, float)) and not isinstance(progress, bool) and progress == progress:
        report(progress=progress / 100)
    return True if state == "completed" else None


def _content(tiiny, path: str, end: float) -> bytes:
    status, _, data = songs._call(tiiny, "GET", path, timeout=300, limit=MAX_VIDEO, end=end)
    if status in (404, 410):
        raise JobError(GONE)
    songs._fine(status)
    if not data:
        raise songs._Stumbled("empty")
    return data


def _follow(look, end: float):
    try:
        return songs.follow(look, end, POLL_S)
    except songs.Slow:
        raise JobError("the video took too long, so it is no longer followed") from None
