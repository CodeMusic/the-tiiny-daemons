"""Run a script from the scripts folder. What the person typed reaches it as JSON on its standard input, and no other way.

What it prints is the reply. If the last line it prints is `FILE: picture.png`, that file is sent too; it must have been
made in the folder the script starts in, which is empty and made for that one run."""
from __future__ import annotations

import atexit
import json
import math
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time

from ..jobs import JobError, Result
from .. import fsutil
from . import MEDIA, Action, Field, clean_env

WINDOWS = os.name == "nt"
DEFAULT_MINUTES, MAX_MINUTES = 5, 60
MAX_OUTPUT = 1024 * 1024
MAX_FILE = 128 * 1024 * 1024
GRACE_S = 2.0  # between asking a script to stop and making it
_running = set()
_starting = threading.Lock()  # held while one is started and noted in _running, so none is missed at the end
_stopping = threading.Event()


class RunScript(Action):
    name = "script"
    title = "Run a script"

    @property
    def folder(self) -> str:
        return os.path.join(self.home, "scripts")

    @property
    def fields(self):
        return [Field("script", "Which script?", "file", self.scripts(), "Scripts live in %s" % self.folder),
                Field("minutes", "Stop it after how many minutes?", "text", help="5 if you leave this empty.", optional=True)]

    def scripts(self):
        """The names that may be run: plain files straight in the folder, never a link or anything below it."""
        return [f for f in plain_files(self.folder) if runnable(os.path.join(self.folder, f))]

    def check(self, fields):
        out = super().check(fields)
        self.limit_s(out)
        return out

    def limit_s(self, fields) -> float:
        typed = fields.get("minutes") or str(DEFAULT_MINUTES)
        try:
            minutes = float(typed)
        except ValueError:
            minutes = math.nan
        if not 0 < minutes <= MAX_MINUTES:
            raise ValueError("The minutes must be a number, %d at most." % MAX_MINUTES)
        return minutes * 60

    def run(self, fields, message, rest, daemon, report) -> Result:
        name = fields.get("script")
        if name not in self.scripts():  # asked again at the moment of running, whatever commands.json says
            raise JobError("that script isn't in the scripts folder")
        try:
            limit_s = self.limit_s(fields)  # before anything is started
        except ValueError:
            raise JobError("that command's minutes are not a number I can use") from None
        fsutil.ensure_dir(report.folder)
        told = json.dumps({"text": message, "rest": rest, "daemon": daemon}) + "\n"
        # Plain files, not pipes: a script may leave a program open behind it, which would hold a pipe open too.
        with tempfile.TemporaryFile() as into, tempfile.TemporaryFile() as out:
            into.write(told.encode("ascii"))
            into.seek(0)
            code = run_program(os.path.join(self.folder, name), report.folder, into, out, limit_s, "the script")
            out.seek(0)
            said = out.read(MAX_OUTPUT).decode("utf-8", "replace").strip()
        if code != 0:
            raise JobError("the script stopped with a problem (code %s)" % code)
        return result_of(said, report.folder, "the script")


def plain_files(folder: str):
    """The names of the files straight in a folder, less hidden ones and links."""
    try:
        with os.scandir(folder) as found:
            return sorted(e.name for e in found if not e.name.startswith(".") and e.is_file(follow_symlinks=False))
    except OSError:
        return []


def runnable(path: str) -> bool:
    ext = os.path.splitext(path)[1].lower()
    if WINDOWS:  # a .bat or .cmd always goes through the command shell, and .ps1 through another: refused
        return ext in (".py", ".exe")
    return ext in (".py", ".sh") or os.access(path, os.X_OK)


def _argv(path: str):
    ext = os.path.splitext(path)[1].lower()
    if not WINDOWS and os.access(path, os.X_OK):
        with open(path, "rb") as f:
            if f.read(2) == b"#!":  # it names its own interpreter
                return [path]
    if ext == ".py":
        return [sys.executable, path]
    if ext == ".sh":
        return ["/bin/bash" if os.path.exists("/bin/bash") else "/bin/sh", path]
    return [path]


def _start(path: str, folder: str, into, out, who: str) -> subprocess.Popen:
    how = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {"start_new_session": True}
    try:
        return subprocess.Popen(_argv(path), cwd=folder, env=dict(clean_env(), PYTHONUTF8="1"), shell=False,
                                stdin=into, stdout=out, stderr=subprocess.DEVNULL, **how)
    except OSError:
        raise JobError(who + " could not be started") from None


def run_program(path: str, folder: str, into, out, limit_s: float, who: str) -> int:
    """Run it, with no shell, to its end, or to ours: from the moment it starts it is in _running, and it is never left."""
    end = time.monotonic() + limit_s
    with _starting:
        if _stopping.is_set():
            raise JobError("the gateway is stopping")
        proc = _start(path, folder, into, out, who)
        _running.add(proc)
    try:
        while True:
            try:
                return proc.wait(0.1)
            except subprocess.TimeoutExpired:
                pass
            if time.monotonic() >= end:
                raise JobError(who + " took too long, so it was stopped")
            if os.fstat(out.fileno()).st_size > MAX_OUTPUT:
                raise JobError(who + " printed too much, so it was stopped")
    finally:
        if proc.returncode is None:
            _end(proc)
        _running.discard(proc)


def _end(proc: subprocess.Popen) -> None:
    """End it and everything it started."""
    if os.name == "nt":
        tool = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "taskkill.exe")
        subprocess.call([tool, "/F", "/T", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        proc.kill()
        proc.wait()
        return
    for how, wait_s in ((signal.SIGTERM, GRACE_S), (signal.SIGKILL, None)):
        try:
            os.killpg(proc.pid, how)  # it leads a group of its own
        except (ProcessLookupError, PermissionError):
            pass
        try:
            proc.wait(wait_s)
        except subprocess.TimeoutExpired:
            pass


@atexit.register
def _end_all() -> None:  # the gateway is stopping: no script is left with nobody to end it, and none waiting begins
    with _starting:
        _stopping.set()
        left = list(_running)
    for proc in left:
        _end(proc)


def result_of(said: str, folder: str, who: str) -> Result:
    lines = said.splitlines()
    if not lines or not lines[-1].startswith("FILE:"):
        return Result(text=said or "Done.")
    name = lines[-1][5:].strip()
    mime = MEDIA.get(os.path.splitext(name)[1].lower())
    path = os.path.join(folder, name)
    if not name or name != os.path.basename(name) or os.path.islink(path) or not os.path.isfile(path):
        raise JobError(who + " named a file it did not make in its own folder")
    if mime is None:
        raise JobError(who + " made a kind of file the app can't show")
    if os.path.getsize(path) > MAX_FILE:
        raise JobError("the file %s made is too big" % who)
    if not os.path.getsize(path):
        raise JobError("the file %s made is empty" % who)
    return Result(text="\n".join(lines[:-1]).strip(), path=path, mime=mime)
