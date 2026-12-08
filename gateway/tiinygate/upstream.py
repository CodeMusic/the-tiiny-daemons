"""One request to the Tiiny, answered as a stream. Only what the gateway chooses is sent: its own key, nothing of the phone's."""
from __future__ import annotations

import http.client
import socket
import time
from typing import Optional
from urllib.parse import urlsplit


READ_S = 60  # for the whole of a reply to come in, unless told otherwise


class UpstreamError(Exception):
    """The Tiiny could not be reached or hung up. The message never holds a key or anyone's words."""


class Upstream:
    def __init__(self, conn, resp, sock=None):
        self._conn = conn
        self._sock = sock  # kept from before getresponse(), which drops conn.sock when the Tiiny says Connection: close
        self._resp = resp
        self.status = resp.status
        self.content_type = resp.getheader("Content-Type") or "application/octet-stream"
        length = resp.getheader("Content-Length")
        self.length = int(length) if length and length.isdigit() and not resp.chunked else None

    def _waits(self) -> Optional[float]:
        """How long one read may wait."""
        sock = self._sock or getattr(self._conn, "sock", None)
        return sock.gettimeout() if sock is not None else None

    def set_timeout(self, seconds: float) -> None:
        """How long one read may wait from now on (the connection was opened with a shorter or longer one)."""
        sock = self._sock or getattr(self._conn, "sock", None)
        if sock is not None:
            try:
                sock.settimeout(seconds)
            except OSError:
                pass

    def read(self, n: int = 65536) -> bytes:
        """Whatever has arrived, at most n bytes; b'' at the end. Raises UpstreamError if the Tiiny falls silent too long."""
        try:
            return self._resp.read1(n)
        except (OSError, http.client.HTTPException, ValueError) as e:
            raise UpstreamError("read: %s" % type(e).__name__)

    def read_all(self, limit: int = 64 * 1024 * 1024, end: Optional[float] = None) -> bytes:
        """The whole of it, or UpstreamError: if it is cut short, or not all here by the time `end` (monotonic)."""
        end = time.monotonic() + READ_S if end is None else end
        wait = self._waits()
        out = bytearray()
        while True:
            left = end - time.monotonic()
            if left <= 0:
                raise UpstreamError("reply too slow")
            self.set_timeout(left if wait is None else min(left, wait))
            b = self.read()
            if not b:
                if self.length is not None and len(out) < self.length:
                    raise UpstreamError("reply cut short")
                return bytes(out)
            out += b
            if len(out) > limit:
                raise UpstreamError("reply too large")

    def close(self) -> None:
        """Safe from another thread: shuts the socket first, so a blocked read wakes up."""
        sock = self._sock or getattr(self._conn, "sock", None)
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        for thing in (self._resp, self._conn):
            try:
                thing.close()
            except OSError:
                pass


def ask(base: str, key: str, method: str, path: str, body: Optional[bytes] = None,
        timeout: float = 30, host: Optional[str] = None, content_type: str = "application/json", opened=None) -> Upstream:
    """Send method path to the Tiiny at base with the Tiiny's key; the reply is read as it arrives (see Upstream)."""
    conn = None
    try:  # a bad URL, port or key is a ValueError here; its text may hold the key, so it is never chained or shown
        parts = urlsplit(base)
        cls = http.client.HTTPSConnection if parts.scheme == "https" else http.client.HTTPConnection
        conn = cls(parts.hostname, parts.port, timeout=timeout)
        headers = {"Authorization": "Bearer " + key, "Accept": "*/*", "Accept-Encoding": "identity"}
        if host:
            headers["Host"] = host
        if body is not None:
            headers["Content-Type"] = content_type
        conn.request(method, path, body=body, headers=headers)
        sock = conn.sock
        if opened is not None:  # told of the socket while the reply is still awaited, so a caller can cut it short
            opened(sock)
        resp = conn.getresponse()
    except (OSError, http.client.HTTPException, ValueError) as e:
        kind = type(e).__name__
        if conn is not None:
            conn.close()
        raise UpstreamError("ask: %s" % kind) from None
    return Upstream(conn, resp, sock)
