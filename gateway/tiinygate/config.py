"""The gateway's settings: where the Tiiny is, its key, and the minds a phone may use."""
from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from typing import List

from . import fsutil

DEFAULT_PATH = os.path.join(os.path.expanduser("~"), ".tiiny-daemons", "config.json")
DEFAULT_PORT = 4710
RESERVED = ("tiiny", "phone")  # whose answer it is, as a phone is told: these are never a mind's
MIND_KINDS = ("openai", "acestep", "singing")


class NameTaken(ValueError):
    """A mind has a name that no mind may have. Its text is that name."""


def reserved(name: str) -> bool:
    return name.strip().casefold() in RESERVED


@dataclass
class Mind:
    name: str
    url: str
    key: str = field(repr=False)  # never shown by a log line or a traceback
    think: str = ""
    quick: str = ""
    speak: str = ""
    kind: str = "openai"
    leaves_home: bool = False

    def __post_init__(self):
        if not isinstance(self.name, str):
            raise ValueError("a mind's name must be words")
        if reserved(self.name):
            raise NameTaken(self.name)
        if self.kind not in MIND_KINDS:
            raise ValueError("mind kind must be one of %s, not %r" % (", ".join(MIND_KINDS), self.kind))


@dataclass
class Config:
    tiiny_url: str
    tiiny_key: str = field(repr=False)
    port: int = DEFAULT_PORT
    minds: List[Mind] = field(default_factory=list)


def load(path: str = DEFAULT_PATH) -> Config:
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return Config(
        tiiny_url=data["tiiny_url"],
        tiiny_key=data["tiiny_key"],
        port=int(data.get("port", DEFAULT_PORT)),
        minds=[Mind(**m) for m in data.get("minds", [])],
    )


def save(path: str, cfg: Config) -> None:
    fsutil.write_private(path, json.dumps(asdict(cfg), indent=2) + "\n")
