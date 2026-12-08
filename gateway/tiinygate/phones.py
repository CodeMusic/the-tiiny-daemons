"""Pairing: one-time codes in, a key per phone out. Only hashes are kept, in a file two processes share."""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import threading
import time
import unicodedata
from collections import deque
from dataclasses import dataclass
from typing import List, Optional, Tuple

from . import fsutil

CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
CODE_LENGTH = 8
CODE_LIFETIME = 600
KINDS = ("owner", "chat")
NAME_MAX = 40
LIMIT_FAILURES = 10
LIMIT_WINDOW = 600


@dataclass(frozen=True)
class Phone:
    name: str
    kind: str
    key_hash: str
    paired_at: float


def _hash(secret: str) -> str:
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()


def _same(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("ascii", "replace"), b.encode("ascii", "replace"))


def _normal_code(typed) -> str:
    return re.sub(r"[\s\-]+", "", typed or "").upper()


def _clean_name(name) -> str:
    kept = "".join(c for c in (name or "") if unicodedata.category(c)[0] != "C")
    return kept.strip()[:NAME_MAX].strip() or "Phone"


class Unreadable(ValueError):
    """phones.json is there and can't be used. Nobody gets in, and nothing is written over it."""


class Phones:
    def __init__(self, path: str, now=time.time):
        self.path = path
        self.now = now
        self._lock = fsutil.FileLock(path)

    # The file is reloaded under the lock on every use, so another process's pair/revoke is seen at once.
    def _load(self) -> dict:
        try:
            text = fsutil.read_text(self.path)
            if text is None:
                return {"phones": [], "codes": []}
            data = json.loads(text)
            sound = (all(isinstance(data[k], list) for k in ("phones", "codes"))
                     and all(isinstance(p[k], str) for p in data["phones"] for k in ("name", "key_hash"))
                     and all(isinstance(c["hash"], str) for c in data["codes"])
                     and all(d["kind"] in KINDS for d in data["phones"] + data["codes"])
                     and all(isinstance(t, (int, float)) and not isinstance(t, bool) for t in [p["paired_at"] for p in data["phones"]] + [c["expires"] for c in data["codes"]]))
        except (OSError, ValueError, KeyError, TypeError, RecursionError):
            sound = False
        if not sound:
            raise Unreadable(self.path)
        return data

    def _save(self, data: dict) -> None:
        fsutil.write_private(self.path, json.dumps(data, indent=2) + "\n")

    @staticmethod
    def _phone(d: dict) -> Phone:
        return Phone(d["name"], d["kind"], d["key_hash"], d["paired_at"])

    def code(self, kind: str) -> str:
        if kind not in KINDS:
            raise ValueError("kind must be 'owner' or 'chat'")
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        with self._lock.held():
            data = self._load()
            now = self.now()
            data["codes"] = [c for c in data["codes"] if c["expires"] > now]
            data["codes"].append({"hash": _hash(code), "kind": kind, "expires": now + CODE_LIFETIME})
            self._save(data)
        return code

    def pair(self, code: str, name: str) -> Optional[Tuple[str, str]]:
        digest = _hash(_normal_code(code))
        with self._lock.held():
            data = self._load()
            now = self.now()
            live = [c for c in data["codes"] if c["expires"] > now]
            match = None
            for c in live:  # compare against every code: no early exit on a partial match
                if _same(c["hash"], digest) and match is None:
                    match = c
            if match is None:
                if len(live) != len(data["codes"]):
                    data["codes"] = live
                    self._save(data)
                return None
            data["codes"] = [c for c in live if c is not match]
            base = _clean_name(name)
            taken = {p["name"] for p in data["phones"]}
            final, n = base, 1
            while final in taken:
                n += 1
                suffix = " %d" % n
                final = base[: NAME_MAX - len(suffix)].rstrip() + suffix
            key = secrets.token_urlsafe(32)
            data["phones"].append(
                {"name": final, "kind": match["kind"], "key_hash": _hash(key), "paired_at": now}
            )
            self._save(data)
            return key, match["kind"]

    def check(self, key) -> Optional[Phone]:
        if not isinstance(key, str) or not key:
            return None
        digest = _hash(key)
        with self._lock.held():
            data = self._load()
        found = None
        for p in data["phones"]:
            if _same(p["key_hash"], digest) and found is None:
                found = p
        return self._phone(found) if found else None

    def list(self) -> List[Phone]:
        with self._lock.held():
            return [self._phone(p) for p in self._load()["phones"]]

    def revoke(self, name: str) -> bool:
        with self._lock.held():
            data = self._load()
            kept = [p for p in data["phones"] if p["name"] != name]
            if len(kept) == len(data["phones"]):
                return False
            data["phones"] = kept
            self._save(data)
            return True


class Limiter:
    """Failures of one kind of attempt (pairing, or wrong keys, as a whole): ten in ten minutes block it for ten minutes."""

    def __init__(self, now=time.time):
        self.now = now
        self._lock = threading.Lock()
        self._failures = {}
        self._blocked_until = {}

    def ok(self, who: str) -> bool:
        with self._lock:
            return self.now() >= self._blocked_until.get(who, 0)

    def failed(self, who: str) -> None:
        with self._lock:
            now = self.now()
            q = self._failures.setdefault(who, deque())
            q.append(now)
            while q and q[0] <= now - LIMIT_WINDOW:
                q.popleft()
            if len(q) >= LIMIT_FAILURES:
                self._blocked_until[who] = now + LIMIT_WINDOW
                q.clear()
