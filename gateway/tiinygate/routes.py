"""The app's whole API, and nothing else. A path that is not matched here is never passed to anyone."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional, Tuple
from urllib.parse import unquote

MODEL_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)?$")
JOB_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
COMMAND_ID = JOB_ID


@dataclass(frozen=True)
class Route:
    kind: str  # "open" | "chat" | "owner": the least a phone must be
    name: str
    args: Tuple[str, ...] = ()


_EXACT = {
    ("GET", "/health"): Route("open", "health"),
    ("POST", "/pair"): Route("open", "pair"),
    ("GET", "/status"): Route("chat", "status"),
    ("POST", "/v1/chat/completions"): Route("chat", "chat"),
    ("POST", "/v1/audio/speech"): Route("chat", "speech"),
    ("POST", "/jobs/song"): Route("chat", "jobs"),
    ("GET", "/commands"): Route("chat", "commands"),
    ("GET", "/tiiny/models"): Route("chat", "models"),
    ("GET", "/tiiny/store"): Route("chat", "store"),
    ("GET", "/tiiny/npu"): Route("chat", "npu"),
    ("GET", "/tiiny/agents"): Route("chat", "agents"),
    ("GET", "/tiiny/connectors"): Route("chat", "connectors"),
}

_JOB = re.compile(r"^/jobs/([^/]+)(/file)?$")
_COMMAND_RUN = re.compile(r"^/commands/([^/]+)/run$")
_MODEL_ACTION = re.compile(r"^/tiiny/models/(.+)/(download|start|stop)$")
_MODEL_ONE = re.compile(r"^/tiiny/models/(.+)$")

# What each listed route is, on the Tiiny. Anything else has no path out.
_UPSTREAM = {
    "chat": "/v1/chat/completions",
    "speech": "/v1/audio/speech",
    "models": "/api/v1/models/?including_downloading=true",  # without it, a download in flight is not listed
    "store": "/api/v1/models/online_models",
    "npu": "/api/v1/npu/status",
    "agents": "/api/services",
    "connectors": "/v1/status",
    "running": "/api/v1/models/running",
    "loaded": "/v1/models",  # the loaded chat models only; the gateway's own question, never a phone's path
    "music": "/v1/music/generate/wav",  # only the gateway's own song jobs go here, never a phone's path
    "videos": "/v1/videos",  # only the gateway's own video jobs go here (actions/video.py)
}


def match(method: str, path: str) -> Optional[Route]:
    """The listed route for this request, or None. The path is unquoted once and never normalised."""
    path = path.split("?", 1)[0].split("#", 1)[0]
    try:
        path = unquote(path, errors="strict")
    except UnicodeDecodeError:
        return None
    if any(ord(c) < 32 or ord(c) == 127 for c in path):
        return None
    hit = _EXACT.get((method, path))
    if hit:
        return hit
    if method == "GET":
        m = _JOB.match(path)
        if m and JOB_ID.match(m.group(1)) and m.group(1) != "song":
            return Route("chat", "jobs", (m.group(1), "file") if m.group(2) else (m.group(1),))
    if method == "POST":
        m = _COMMAND_RUN.match(path)
        if m and COMMAND_ID.match(m.group(1)):
            return Route("chat", "commands", (m.group(1),))
        m = _MODEL_ACTION.match(path)
        if m and MODEL_ID.match(m.group(1)):
            return Route("owner", m.group(2), (m.group(1),))
    if method == "DELETE":
        m = _MODEL_ONE.match(path)
        if m and MODEL_ID.match(m.group(1)):
            return Route("owner", "delete", (m.group(1),))
    return None


def upstream_path(route: Route) -> str:
    """The Tiiny's own path for a route (model ids are already checked to hold no dot-dot or odd byte)."""
    if route.name in ("download", "start", "stop"):
        return "/api/v1/models/%s/%s" % (route.args[0], route.name)
    if route.name == "delete":
        return "/api/v1/models/%s" % route.args[0]
    return _UPSTREAM[route.name]
