"""Private state files: created 0600 from the start, replaced atomically, locked across processes."""
from __future__ import annotations

import contextlib
import os
import tempfile
import threading

try:  # POSIX
    import fcntl
except ImportError:  # Windows
    fcntl = None
    import msvcrt


def ensure_dir(folder: str) -> None:
    """Make the folder (and parents) if absent; a folder we create is 0700. Best effort on Windows."""
    if os.path.isdir(folder):
        return
    try:
        os.makedirs(folder, mode=0o700, exist_ok=True)
        os.chmod(folder, 0o700)
    except OSError:
        if not os.path.isdir(folder):
            raise


def write_private(path: str, text: str) -> None:
    """Write text to path atomically; the file never exists at a mode wider than 0600."""
    path = os.path.abspath(path)
    folder = os.path.dirname(path)
    ensure_dir(folder)
    # mkstemp creates its file 0600 at open(), so there is no window at a wider mode.
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=folder)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise


def read_text(path: str):
    """The file's text, or None if it does not exist."""
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return None


class FileLock:
    """An exclusive lock on path + '.lock', good across threads and processes."""

    def __init__(self, path: str):
        self.lock_path = os.path.abspath(path) + ".lock"
        self._thread_lock = threading.Lock()

    @contextlib.contextmanager
    def held(self):
        with self._thread_lock:
            ensure_dir(os.path.dirname(self.lock_path))
            fd = os.open(self.lock_path, os.O_RDWR | os.O_CREAT, 0o600)
            try:
                if fcntl is not None:
                    fcntl.flock(fd, fcntl.LOCK_EX)
                else:
                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_LOCK, 1)  # retries for about ten seconds
                try:
                    yield
                finally:
                    if fcntl is not None:
                        fcntl.flock(fd, fcntl.LOCK_UN)
                    else:
                        os.lseek(fd, 0, os.SEEK_SET)
                        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
            finally:
                os.close(fd)
