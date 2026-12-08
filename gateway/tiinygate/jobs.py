"""Jobs, for work too long for one request: a tunnel may cut a request that is silent for minutes, so a phone starts a
job and asks after it. A job is seen only by the phone that began it; one job of a kind runs at a time and the rest wait."""
from __future__ import annotations

import hmac
import os
import re
import secrets
import shutil
import threading
import time
from collections import deque
from dataclasses import dataclass
from typing import Callable, Optional, Tuple

from . import fsutil

DEFAULT_ROOT = os.path.join(os.path.expanduser("~"), ".tiiny-daemons", "jobs")
KEEP_S = 6 * 3600  # a finished job, and its file, are kept this long
MAX_WAITING = 3  # per kind, behind the one running
MAX_FILE = 128 * 1024 * 1024  # none bigger is sent
MAX_KEPT = 40  # finished jobs kept at once; the oldest go first
_OURS = re.compile(r"^[0-9a-f]{32}$")  # a job's folder: only these are ever cleared


class Busy(Exception):
    """Too many jobs of this kind are already waiting."""


class JobError(Exception):
    """A failure whose message is fit for a phone to read: it holds no key and no one's words."""


@dataclass
class Result:
    text: str = ""
    path: Optional[str] = None  # a file made with report.new_file()
    mime: str = ""
    by: str = ""  # who made it, if the work did not say so while it went


class Report:
    """What a piece of work is handed: call it for progress and who is making it; it makes the job's own files."""

    def __init__(self, job: "_Job"):
        self._job = job
        self.folder = job.folder

    def __call__(self, progress: Optional[float] = None, by: Optional[str] = None) -> None:
        if progress is not None:
            self._job.progress = max(0.0, min(1.0, float(progress)))
        if by is not None:
            self._job.by = str(by)[:60]

    def new_file(self, suffix: str = "") -> str:
        """A fresh path in this job's private folder; its name is the gateway's own, never a phone's."""
        fsutil.ensure_dir(self.folder)
        path = os.path.join(self.folder, secrets.token_hex(8) + re.sub(r"[^A-Za-z0-9.]", "", suffix)[:8])
        os.close(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))  # made 0600 here, so a writer cannot widen it
        return path


class _Job:
    def __init__(self, id: str, kind: str, work: Callable, owner: str, folder: str, request: str = ""):
        self.id, self.kind, self.owner, self.folder, self.request = id, kind, owner, folder, request
        self.work: Optional[Callable] = work  # until it is over
        self.state, self.progress, self.by, self.text, self.mime, self.error = "queued", 0.0, "", "", "", None
        self.path: Optional[str] = None
        self.finished_at: Optional[float] = None


class Jobs:
    def __init__(self, root: str = DEFAULT_ROOT, now: Callable[[], float] = time.time, keep_s: float = KEEP_S,
                 max_waiting: int = MAX_WAITING, max_kept: int = MAX_KEPT):
        self.root = os.path.abspath(root)
        self.now, self.keep_s, self.max_waiting, self.max_kept = now, keep_s, max_waiting, max_kept
        self._lock = threading.Lock()
        self._jobs = {}  # id -> _Job
        self._waiting = {}  # kind -> deque of ids behind the running one
        self._running = {}  # kind -> id
        self._closed = False
        fsutil.ensure_dir(self.root)
        self._clear()  # what an earlier run left

    # ---- starting ----
    def start(self, kind: str, work: Callable, owner_key_hash: str, request: str = "") -> str:
        """Begin work(report) -> Result; Busy if too many of this kind are waiting already. `request` is the phone's own name
        for what it asks: the same one again is the same job."""
        self.sweep()
        with self._lock:
            if self._closed:
                raise Busy(kind)
            before = self._asked(request, owner_key_hash)
            if before is not None and before.kind == kind:
                return before.id
            line = self._waiting.setdefault(kind, deque())
            if kind in self._running and len(line) >= self.max_waiting:
                raise Busy(kind)
            ident = secrets.token_hex(16)
            job = _Job(ident, kind, work, owner_key_hash, os.path.join(self.root, ident), request)
            self._jobs[ident] = job
            if kind in self._running:
                line.append(ident)
            else:
                self._running[kind] = ident
                job.state = "making"
                threading.Thread(target=self._run, args=(kind,), daemon=True).start()
        return ident

    def _run(self, kind: str) -> None:
        while True:
            with self._lock:
                job = self._jobs.get(self._running.get(kind))
            if job is not None:
                self._do(job)
            with self._lock:
                if self._closed:
                    return
                line = self._waiting.get(kind)
                while line:
                    nxt = self._jobs.get(line.popleft())
                    if nxt is not None:  # a job swept away while it waited is skipped
                        self._running[kind] = nxt.id
                        nxt.state = "making"
                        break
                else:
                    self._running.pop(kind, None)
                    return

    def _do(self, job: _Job) -> None:
        try:
            result = job.work(Report(job))
            if result.path is not None:
                inside = os.path.realpath(result.path).startswith(os.path.realpath(job.folder) + os.sep)
                if not inside or not os.path.isfile(result.path):
                    raise JobError("the job made no file")
            with self._lock:
                job.text, job.mime, job.path = result.text, result.mime, result.path
                job.by = result.by or job.by
                job.progress, job.state, job.finished_at = 1.0, "done", self.now()  # together: one seen finished has its time
        except BaseException as e:  # only a JobError's words are shown: anything else may hold a key or someone's words
            with self._lock:
                job.error = str(e) if isinstance(e, JobError) else "the job failed"
                job.state, job.finished_at = "failed", self.now()
            shutil.rmtree(job.folder, ignore_errors=True)
        finally:
            job.work = None  # it holds all that was sent: a melody is megabytes
            if self._closed:
                shutil.rmtree(job.folder, ignore_errors=True)
            self.sweep()

    # ---- asking ----
    def _asked(self, request: str, owner: str) -> Optional[_Job]:
        return next((j for j in self._jobs.values() if request and j.request == request and self._mine(j.id, owner)), None)

    def asked(self, request: str, owner_key_hash: str) -> Optional[dict]:
        """The job this phone began with this request."""
        with self._lock:
            job = self._asked(request, owner_key_hash)
        return self.get(job.id, owner_key_hash) if job else None

    def _mine(self, ident: str, owner: str) -> Optional[_Job]:
        job = self._jobs.get(ident) if isinstance(ident, str) else None
        if job is None or not hmac.compare_digest(job.owner.encode("ascii", "replace"), owner.encode("ascii", "replace")):
            return None
        return job

    def get(self, ident: str, owner_key_hash: str) -> Optional[dict]:
        self.sweep()
        with self._lock:
            job = self._mine(ident, owner_key_hash)
            if job is None:
                return None
            return {"id": job.id, "kind": job.kind, "state": job.state, "progress": job.progress, "by": job.by,
                    "text": job.text, "mime": job.mime, "error": job.error}

    def file(self, ident: str, owner_key_hash: str) -> Optional[Tuple[str, str]]:
        """(path, mime) of a finished job's file, or None (unknown, another phone's, not done, or no file)."""
        self.sweep()
        with self._lock:
            job = self._mine(ident, owner_key_hash)
            if job is None or job.state != "done" or not job.path or not os.path.isfile(job.path):
                return None
            return job.path, job.mime

    def state_of(self, ident: str, owner_key_hash: str) -> Optional[str]:
        with self._lock:
            job = self._mine(ident, owner_key_hash)
            return job.state if job else None

    def unfinished(self) -> int:
        with self._lock:
            return sum(j.finished_at is None for j in self._jobs.values())

    # ---- tidying ----
    def _clear(self) -> None:
        for name in os.listdir(self.root):  # only what looks like ours
            if _OURS.match(name):
                shutil.rmtree(os.path.join(self.root, name), ignore_errors=True)

    def close(self) -> None:
        """The gateway is stopping: nothing more is begun, and no file is left behind."""
        with self._lock:
            self._closed = True
        try:
            self._clear()
        except OSError:
            pass  # cleared when it next starts

    def sweep(self) -> None:
        """Forget finished jobs six hours old, and the oldest past the limit; their files go with them."""
        with self._lock:
            now = self.now()
            done = sorted((j for j in self._jobs.values() if j.finished_at is not None), key=lambda j: j.finished_at)
            gone = [j for j in done if now - j.finished_at >= self.keep_s]
            rest = [j for j in done if j not in gone]
            gone += rest[: max(0, len(rest) - self.max_kept)]
            for j in gone:
                del self._jobs[j.id]
        for j in gone:
            shutil.rmtree(j.folder, ignore_errors=True)
