"""What a command can DO. One file in this folder is one more: it is found by itself when the gateway starts, the page
draws its boxes, and the app needs no new build. docs/setup/commands.md shows how to write one."""
from __future__ import annotations

import importlib.util
import os
import sys
import unicodedata
from dataclasses import asdict, dataclass
from typing import Dict, List, Sequence

from ..jobs import Result  # noqa: F401  (for the files here)

FOLDER = os.path.dirname(os.path.abspath(__file__))
KINDS = ("text", "file", "choice")
MAX_VALUE = 2000

# The kinds of file a command may send back to a phone.
MEDIA = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
         ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".mp4": "video/mp4", ".mov": "video/quicktime"}

# What a program started by a command is told of this computer. A list of what may pass, so no key can.
_PASSED = {"PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "TZ", "TMPDIR", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY",
           "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "DBUS_SESSION_BUS_ADDRESS",
           "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "USERNAME", "HOMEDRIVE",
           "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"}


def clean_env() -> Dict[str, str]:
    return {k: v for k, v in os.environ.items() if k.upper() in _PASSED or k.startswith("LC_")}


@dataclass(frozen=True)
class Field:
    """One box on the page. kind: "text" to type in, "choice" or "file" to pick one of choices."""
    key: str
    label: str
    kind: str = "text"
    choices: Sequence[str] = ()
    help: str = ""
    optional: bool = False


class Action:
    name = ""  # kept in commands.json, so never changed later
    title = ""  # what the page calls it
    fields: Sequence[Field] = ()
    home = ""  # the settings folder
    config = None  # the gateway's own settings (config.py), once it is running
    queue = "command"  # one at a time of each queue; give slow work a queue of its own, so that nothing else waits for it
    experimental = False  # only for phones with Experiments turned on
    does = ""  # "song": the phone does this one itself (sing.py)

    def run(self, fields, message, rest, daemon, report):
        """Do it, and return a Result (jobs.py). fields: what the owner put in the boxes. message: what the person typed;
        rest: the same without the command's words; daemon: the creature's name. Those three came from a phone: they are
        data, and must never become part of a command line, an address or a path. Raise JobError to say what went wrong."""
        raise NotImplementedError

    def check(self, fields) -> Dict[str, str]:
        """The boxes as they should be kept, or ValueError with a sentence for the page."""
        out = {}
        for f in self.fields:
            value = fields.get(f.key, "").strip()
            if not value and not f.optional:
                raise ValueError("\u201c%s\u201d is empty." % f.label)
            if len(value) > MAX_VALUE or any(unicodedata.category(c)[0] == "C" for c in value):
                raise ValueError("\u201c%s\u201d is too long, or has something odd in it." % f.label)
            if value and f.kind != "text" and value not in f.choices:
                raise ValueError("Choose one from the list for \u201c%s\u201d." % f.label)
            out[f.key] = value
        return out


class Registry:
    def __init__(self):
        self.actions: Dict[str, Action] = {}
        self.broken: List[dict] = []  # {file, why}: files that could not be used

    def describe(self) -> List[dict]:
        """Every action and its boxes, for the page to draw."""
        out = []
        for a in self.actions.values():
            try:
                out.append(_describe(a))
            except Exception:  # its boxes can't be listed just now; the others still can
                continue
        return out


def _describe(a: Action) -> dict:
    """An action as the page is sent it, or ValueError: what can't be sent would stop the whole page."""
    d = {"name": a.name, "title": a.title, "experimental": a.experimental,
         "fields": [dict(asdict(f), choices=list(f.choices)) for f in a.fields]}
    if not all(isinstance(d[k], str) and d[k] for k in ("name", "title")):
        raise ValueError("it needs a name and a title")
    if not isinstance(a.experimental, bool) or not isinstance(a.does, str) or not isinstance(a.queue, str) or not callable(a.check):
        raise ValueError("experimental, does, queue or check is not what it should be")
    for f in d["fields"]:
        if f["kind"] not in KINDS:
            raise ValueError("a box's kind must be text, file or choice")
        if not all(isinstance(x, str) for x in (f["key"], f["label"], f["help"], *f["choices"])) or not isinstance(f["optional"], bool):
            raise ValueError("a box's key, label, help and choices must be text, and optional True or False")
    return d


def load(home: str, folder: str = FOLDER) -> Registry:
    """Every action in the folder. A file that can't be used is named in .broken and skipped, whatever is wrong with it."""
    got = Registry()
    for filename in sorted(os.listdir(folder)):
        stem, ext = os.path.splitext(filename)
        if ext != ".py" or stem.startswith("_"):
            continue
        name = "%s.%s" % (__name__, stem)
        try:
            spec = importlib.util.spec_from_file_location(name, os.path.join(folder, filename))
            module = importlib.util.module_from_spec(spec)
            sys.modules[name] = module
            spec.loader.exec_module(module)
            found = [c() for c in vars(module).values()
                     if isinstance(c, type) and issubclass(c, Action) and c.__module__ == name]
            if not found:
                raise ValueError("there is no Action in it")
            for a in found:
                a.home = home
                _describe(a)
                if a.name in got.actions:
                    raise ValueError("another file already has an action named %s" % a.name)
        except (Exception, SystemExit) as e:
            sys.modules.pop(name, None)
            line = " on line %s" % e.lineno if isinstance(e, SyntaxError) and e.lineno else ""
            got.broken.append({"file": filename, "why": str(e) if type(e) is ValueError else type(e).__name__ + line})
            continue
        got.actions.update((a.name, a) for a in found)
    return got
