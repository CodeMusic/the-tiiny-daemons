"""Open an application or a page on this computer: the one the owner chose, told nothing of what was typed."""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import threading
from urllib.parse import urlsplit

from ..jobs import JobError, Result
from . import Action, Field, clean_env

WAIT_S = 30
_SCHEME = re.compile(r"[A-Za-z][A-Za-z0-9+.-]+:")  # two letters or more: C:\ is a place on Windows


def is_page(what: str) -> bool:
    return bool(re.match(r"https?://", what, re.I))


class OpenApp(Action):
    name = "open_app"
    title = "Open an application or page"
    fields = [Field("what", "What should it open?", "text",
                    help="An application's name, such as Calculator, or a page's address, starting with https://")]
    platform = sys.platform
    startfile = staticmethod(getattr(os, "startfile", lambda what: None))  # Windows only

    def check(self, fields):
        out = super().check(fields)
        what = out["what"]
        if is_page(what):
            try:
                ok = bool(urlsplit(what).hostname) and re.fullmatch(r"[!-~]+", what)
            except ValueError:
                ok = False
            if not ok:
                raise ValueError("That page's address is not one I can use.")
        elif what.startswith("-") or _SCHEME.match(what):
            raise ValueError("I can open an application by its name, or a page that starts with http:// or https://")
        return out

    def run(self, fields, message, rest, daemon, report) -> Result:
        try:
            what = self.check(fields)["what"]
        except ValueError:
            raise JobError("that command has nothing I can open") from None
        if not self._open(what):
            raise JobError("the home computer could not open it")
        return Result(text="It's open on the home computer.")

    def _open(self, what: str) -> bool:
        if self.platform == "win32":
            try:
                self.startfile(what)
                return True
            except OSError:
                return False
        if self.platform == "darwin":
            return self.start(["/usr/bin/open", what] if is_page(what) else ["/usr/bin/open", "-a", what], True) == 0
        program = shutil.which("xdg-open" if is_page(what) else what)
        if program is None:
            return False
        return self.start([program, what], True) == 0 if is_page(what) else self.start([program], False) == 0

    @staticmethod
    def start(argv, wait: bool) -> int:
        """Start it, with no shell. wait: it is a helper that opens the thing and ends, so see how it went; otherwise it is
        the thing itself, and is left running."""
        try:
            proc = subprocess.Popen(argv, env=clean_env(), shell=False, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL, start_new_session=True)
        except OSError:
            return 1
        if not wait:
            threading.Thread(target=proc.wait, daemon=True).start()
            return 0
        try:
            return proc.wait(WAIT_S)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            return 1
