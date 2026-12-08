"""Run a skill: work that takes minutes, as two programs. `start` sets it going and ends; `check` says how it is getting on.

A skill is a folder in the skills folder, with a program named start and one named check in it (start.py, start.sh, or plain
start). Both are run as a script is (script.py): no shell, and what the person typed as JSON on standard input. They start in
one folder, empty and made for that one run. The last thing check prints is GOING, GOING 40 (per cent), DONE, FAILED, or
FILE: film.mp4, which must be in that folder; with DONE or FILE, what it printed before is the reply."""
from __future__ import annotations

import json
import os
import re
import tempfile
import time

from ..jobs import JobError, Result
from .. import fsutil
from . import Action, Field
from .script import MAX_OUTPUT, plain_files, result_of, run_program, runnable

START_S, CHECK_S = 60, 60  # for each to end in
LOOK_S = 5.0  # between one check and the next
WHOLE_S = 3600  # from start to done
MAX_STARTED = 2000  # letters of what start printed, for check to know the work by
_GOING = re.compile(r"GOING(?: (\d{1,3})%?)?")


class RunSkill(Action):
    name = "skill"
    title = "Run a skill"
    queue = "skill"  # long: nothing else is to wait for one
    experimental = True

    @property
    def folder(self) -> str:
        return os.path.join(self.home, "skills")

    @property
    def fields(self):
        return [Field("skill", "Which skill?", "file", sorted(self.skills()), "Skills live in %s" % self.folder)]

    def skills(self):
        """{name: (start, check)}: the folders straight in the skills folder that have both. Never a link."""
        out = {}
        try:
            if os.path.islink(self.folder):
                return out
            with os.scandir(self.folder) as found:
                folders = [e for e in found if not e.name.startswith(".") and e.is_dir(follow_symlinks=False)]
        except OSError:
            return out
        for e in folders:
            programs = {os.path.splitext(f)[0]: os.path.join(e.path, f) for f in plain_files(e.path) if runnable(os.path.join(e.path, f))}
            if "start" in programs and "check" in programs:
                out[e.name] = programs["start"], programs["check"]
        return out

    def run(self, fields, message, rest, daemon, report) -> Result:
        try:
            start, check = self.skills()[fields.get("skill")]  # asked again at the moment of running
        except KeyError:
            raise JobError("that skill isn't in the skills folder") from None
        fsutil.ensure_dir(report.folder)
        end = time.monotonic() + WHOLE_S
        told = {"text": message, "rest": rest, "daemon": daemon}
        told["started"] = _said(start, report.folder, told, START_S)[:MAX_STARTED]
        while True:
            said = _said(check, report.folder, told, CHECK_S)
            before, _, last = said.rpartition("\n")
            going = _GOING.fullmatch(last)
            if last.startswith("FILE:"):
                return result_of(said, report.folder, "the skill")
            if last == "DONE":
                return Result(text=before.strip() or "Done.")
            if last == "FAILED":
                raise JobError("the skill could not do it")
            if not going:
                raise JobError("the skill did not say how it is getting on")
            if going.group(1):
                report(progress=int(going.group(1)) / 100)
            if time.monotonic() + LOOK_S >= end:
                raise JobError("the skill took too long, so it is no longer followed")
            time.sleep(LOOK_S)


def _said(program: str, folder: str, told: dict, limit_s: float) -> str:
    """What it printed, run to its end. One that goes wrong is never run again."""
    with tempfile.TemporaryFile() as into, tempfile.TemporaryFile() as out:
        into.write((json.dumps(told) + "\n").encode("ascii"))
        into.seek(0)
        code = run_program(program, folder, into, out, limit_s, "the skill")
        out.seek(0)
        said = out.read(MAX_OUTPUT).decode("utf-8", "replace").strip()
    if code != 0:
        raise JobError("the skill stopped with a problem (code %s)" % code)
    return said.replace("\r\n", "\n")
