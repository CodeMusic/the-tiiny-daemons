"""A pretend Tiiny for the tests: the shapes docs/tiiny-api.md recorded, a key check, and a note of every request it gets."""
from __future__ import annotations

import io
import json
import math
import select
import socket
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Optional
from urllib.parse import unquote

KEY = "standin-key-not-real"
VOICE = "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign"  # the one the app looks for
MUSIC = "ACE-Step/AceStep-XL-Turbo"  # and for songs
VIDEO = "Pretend/Video"
FILM = b"\0\0\0\x18ftypmp42pretend film"
CONNECTOR_HOST = "connector.api.tiiny"

MODEL = {"id": "Pretend/Model-1", "display_name": "Model-1", "type": "Image-Text-to-Text", "size": 1000,
         "status": "running", "progress": 100.0, "npu_usage": 47}


class Shelf:
    """Models that download, load, unload and go, for `demo`. Nothing waits: each answer is worked out from the time."""
    TOTAL_MB = 49024.0
    BAD_LUCK = "Pretend/Bad-Luck"  # its download always stops at 40%

    def __init__(self, download_s: float = 120, load_s: float = 4, now=time.monotonic):
        self.download_s, self.load_s, self.now = download_s, load_s, now
        self.lock = threading.RLock()
        self.known = {}  # id -> row
        self.here = {}  # id -> when it was loaded, or None: on the shelf only
        self.coming = {}  # id -> when its download began

        def add(name, kind, gb, share, params=""):
            self.known["Pretend/" + name] = {"id": "Pretend/" + name, "display_name": name, "type": kind, "params": params,
                                             "size": int(gb * 1e9), "npu_usage": share}

        add("Model-1", "Image-Text-to-Text", 17.4, 47, "35B")
        self.known[VOICE] = {"id": VOICE, "display_name": "Voice-Design", "type": "Text-to-Speech", "params": "1.7B",
                             "size": int(3.6e9), "npu_usage": 7}
        self.known[MUSIC] = {"id": MUSIC, "display_name": "AceStep-XL-Turbo", "type": "Music Generation", "params": "",
                             "size": int(11.2e9), "npu_usage": 40}
        add("Music", "Music Generation", 11.2, 40)
        add("Pictures", "Text-to-Image", 12.9, 23)
        add("Small-Chat", "Text Generation", 2.5, 9, "4B")
        add("Bad-Luck", "Text Generation", 4.7, 14, "8B")
        kinds = ("Text Generation", "Image-Text-to-Text", "ASR", "Text-to-Speech", "Music Generation", "Text-to-Image",
                 "Text Embedding", "Text Reranking", "Text-to-Video", "Image-to-3D", "Image-to-Text", "Text Classification")
        for i in range(2, 100):
            add("Model-%d" % i, kinds[i % len(kinds)], 0.4 + i % 23, i % 60, "%dB" % (1 + i % 35))
        self.here = {"Pretend/Model-1": self.now() - load_s, MUSIC: None, "Pretend/Music": None, "Pretend/Pictures": None}

    def _settle(self):
        for ident, began in list(self.coming.items()):
            done = (self.now() - began) / self.download_s
            if done >= 1 or (ident == self.BAD_LUCK and done >= .4):
                del self.coming[ident]
                if done >= 1 and ident != self.BAD_LUCK:
                    self.here[ident] = None

    def _state(self, ident):
        if ident in self.coming:
            return "downloading", round((self.now() - self.coming[ident]) / self.download_s * 100, 1)
        if ident not in self.here:
            return "not_downloaded", 0
        since = self.here[ident]
        return ("downloaded" if since is None else "running" if self.now() - since >= self.load_s else "loading"), 100.0

    def models(self, downloading: bool):
        with self.lock:
            self._settle()
            out = []
            for ident in list(self.here) + (list(self.coming) if downloading else []):
                status, progress = self._state(ident)
                out.append(dict(self.known[ident], status=status, progress=progress))
            return out

    def store(self):
        with self.lock:
            self._settle()
            out = []
            for ident, m in self.known.items():
                status, progress = self._state(ident)
                out.append({"model_id": ident, "fullname": ident, "name": m["display_name"], "type": m["type"],
                            "params": m["params"], "npu_usage": m["npu_usage"], "status": status, "progress": progress,
                            "desc": "A pretend model. " * 180,
                            "tags": [{"tag_name": m["display_name"], "size": m["size"], "status": status, "progress": progress}]})
            return out

    def loaded(self):
        """The loaded models that can chat."""
        return [{"id": m["id"], "type": m["type"], "supports_chat": True} for m in self.models(False)
                if m["status"] == "running" and m["type"] in ("Text Generation", "Image-Text-to-Text")]

    def running(self):
        return [ident for ident, since in self.here.items() if since is not None]

    def speaks(self, ident):
        return any(m["id"] == ident and m["status"] == "running" and m["type"] == "Text-to-Speech" for m in self.models(False))

    def plays(self, ident):
        return any(m["id"] == ident and m["status"] == "running" and m["type"] == "Music Generation" for m in self.models(False))

    def npu(self, busy):
        with self.lock:
            share = sum(self.known[i]["npu_usage"] for i in self.running())
            return {"sn": "SN-FAKE-0001", "npu": {"status": "ready"},
                    "devices": [{"mem_total_mb": self.TOTAL_MB, "mem_used_mb": self.TOTAL_MB * share / 100,
                                 "util_percent": 60.0 if any(busy.values()) else 0.0}],
                    "occupants": [{"app_id": "API", "activate_model": [
                        {"model_name": i, "active_request_count": busy.get(i, 0)} for i in self.running()]}]}

    def do(self, what: str, ident: str):
        """(code, object) for download, start, stop or delete."""
        with self.lock:
            self._settle()
            if ident not in self.known or (what != "download" and ident not in self.here and ident not in self.coming):
                return 404, {"error": {"message": "no such model"}}
            if what == "download":
                if ident in self.here or ident in self.coming:
                    return 409, {"error": {"message": "already here, or on its way"}}
                self.coming[ident] = self.now()
            elif what == "delete":
                self.coming.pop(ident, None)
                self.here.pop(ident, None)
            elif ident not in self.here:
                return 409, {"error": {"message": "not downloaded yet"}}
            elif what == "stop":
                self.here[ident] = None
            elif self.here[ident] is None:
                if sum(self.known[i]["npu_usage"] for i in self.running() + [ident]) > 100:
                    return 503, {"error": {"message": "Not enough NPU memory."}}
                self.here[ident] = self.now()
            return 200, {"ok": True}


def hum(words: str, seconds: Optional[float] = None) -> bytes:
    """A quiet WAV, two notes by turns, about as long as the words take to say, or as long as asked."""
    rate, out = 16000, bytearray()
    for i in range(int(rate * (seconds or min(8, .4 + len(words) * .04)))):
        swell = min(1, (i % 4000) / 400, (4000 - i % 4000) / 400)
        out += int(900 * swell * math.sin(i * 2 * math.pi * (220 if i // 4000 % 2 else 277) / rate)).to_bytes(2, "little", signed=True)
    with io.BytesIO() as held:
        with wave.open(held, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(bytes(out))
        return held.getvalue()


class Standin(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, port: int, key: str):
        super().__init__(("127.0.0.1", port), _Handler)
        self.key = key
        self.requests = []  # (method, path, headers as a lowercase dict, body bytes)
        self.pieces = ["Hel", "lo"]
        self.gates = {}  # piece index -> Event the test sets to let that piece out
        self.probe_s = 0.05  # while waiting, send a keep-alive this often (None: stay silent, and so never notice a hang-up)
        self.first_keepalive = True
        self.quiet_s = 0.0  # silence before anything is sent
        self.closed = threading.Event()  # set when the other side hung up on a chat
        self.piece_s = 0.0  # pause after each piece
        self.close_header = False  # answer "Connection: close", as an HTTP/1.0-ish Tiiny would
        self.die_after = None  # hang up (no closing chunk) after this many pieces
        self.no_finish = False  # end cleanly but with no finish_reason and no [DONE]
        self.error_event = None  # send this as an in-stream {"error": ...} event after the pieces
        self.speech = b"RIFF-pretend-audio"
        self.refuse = None  # (code, object): answer a chat with this at once, as a busy or absent model would
        self.head_quiet_s = 0.0  # a chat is not answered at all (not even headers) for this long
        self.speech_refuse = None  # (code, object): answer a speech request with this at once
        self.speech_quiet_s = 0.0  # silence before the audio
        self.speech_cut = False  # send some audio, then hang up on a promised length
        self.music = None  # bytes the music route returns; None: no music model is loaded (503)
        self.video = None  # bytes of the video every request makes; None: no video model is loaded
        self.video_id, self.video_state, self.video_looks = "video-1", "completed", 1  # as it ends, after so many looks
        self.video_cuts = []  # what _cut is to be told, for each time the file is asked for
        self.video_503, self.video_content, self.video_stumbles = False, None, []  # refuse to begin; a code instead of the file; codes instead of looks
        self.video_looked = 0
        self.shelf = None  # a Shelf: models that come and go; None: always the same one
        self.loaded = [{"id": MODEL["id"], "supports_chat": True}]  # what /v1/models lists, when there is no shelf
        self.models_quiet_s = 0.0  # silence before that list
        self.busy = {}  # model -> chats it is answering now
        self.lock = threading.Lock()

    def handle_error(self, request, client_address):
        pass  # a phone-side hang-up is expected here; the chat handler already noted it

    @property
    def url(self) -> str:
        return "http://127.0.0.1:%d" % self.server_address[1]

    def seen(self, path: str):
        return [r for r in self.requests if r[1] == path]

    def stop(self) -> None:
        self.shutdown()
        self.server_close()


def make(port: int = 0, key: str = KEY) -> Standin:
    return Standin(port, key)


def start(port: int = 0, key: str = KEY, shelf: Optional[Shelf] = None) -> Standin:
    srv = make(port, key)
    srv.shelf = shelf
    threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
    return srv


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _reply(self, code, obj=None, raw=None, ctype="application/json"):
        data = raw if raw is not None else json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _hold(self, seconds) -> bool:
        """Say nothing for seconds, noticing a hang-up as a real server would; False if the other side left."""
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            ready, _, _ = select.select([self.connection], [], [], 0.02)
            if ready and self.connection.recv(1, socket.MSG_PEEK) == b"":
                self.server.closed.set()
                self.close_connection = True
                return False
        return True

    def _speech(self, body: bytes):
        srv = self.server
        audio = srv.speech
        if srv.shelf:
            req = json.loads(body)
            if not srv.shelf.speaks(req.get("model")):
                return self._reply(503, {"error": {"message": "No suitable model is currently running."}})
            if req["model"] == VOICE and not req.get("instructions"):  # as the real one does
                return self._reply(500, {"error": {"message": "Internal server error"}})
            audio = hum(req.get("input") or "")
        if srv.speech_refuse:
            return self._reply(srv.speech_refuse[0], srv.speech_refuse[1])
        if not self._hold(srv.speech_quiet_s):
            return
        try:
            if srv.speech_cut:
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(audio) + 100))
                self.end_headers()
                self.wfile.write(audio)
                self.wfile.flush()
                self.connection.shutdown(2)
                self.close_connection = True
                return
            self._reply(200, raw=audio, ctype="audio/wav")
        except (BrokenPipeError, ConnectionError):
            srv.closed.set()

    def _chunk(self, data: bytes):
        self.wfile.write(b"%x\r\n%s\r\n" % (len(data), data))
        self.wfile.flush()

    def _handle(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n) if n else b""
        srv = self.server
        with srv.lock:
            srv.requests.append((self.command, self.path, {k.lower(): v for k, v in self.headers.items()}, body))
        if self.headers.get("Authorization") != "Bearer " + srv.key:
            return self._reply(401, {"error": {"message": "bad key"}})
        path, host = self.path.replace("/api/v1/models/?including_downloading=true", "/api/v1/models/"), (self.headers.get("Host") or "").split(":")[0]
        if path.startswith("/v1/videos"):
            return self._videos(path, body)
        if srv.shelf:
            got = self._on_the_shelf(path)
            if got:
                return self._reply(*got)
        if self.command == "GET":
            if path == "/v1/status":
                if host != CONNECTOR_HOST:
                    return self._reply(404, {"error": "wrong host"})
                return self._reply(200, {"service": "connectors", "channels": {
                    "discord": {"enabled": True, "running": False, "connected": False, "detail": "Discord token not configured"},
                    "telegram": {"enabled": True, "running": True, "connected": True, "token": "SECRET-TOKEN-123"}},
                    "queues": {"inbound_events": 0}})
            if path == "/api/v1/models/":
                return self._reply(200, {"object": "list", "data": [MODEL] + (
                    [dict(MODEL, id=VIDEO, type="Text-to-Video")] if srv.video is not None else [])})
            if path == "/v1/models":
                if not self._hold(srv.models_quiet_s):
                    return
                return self._reply(200, {"object": "list", "data": srv.loaded})
            if path == "/api/v1/models/running":
                return self._reply(200, {"running": [MODEL["id"]], "pending": []})
            if path == "/api/v1/models/online_models":
                return self._reply(200, [{"model_id": "Store/Model-2", "status": "not_downloaded", "tags": [{"size": 5}]}])
            if path == "/api/v1/npu/status":
                return self._reply(200, {"sn": "SN-FAKE-0001", "devices": [{"mem_total_mb": 49024.0, "mem_used_mb": 22697.0, "pci_address": "0000:3b:00.0"}], "npu": {"status": "ready"}})
            if path == "/api/services":
                return self._reply(200, [{"id": "tiinymusic", "status": "stopped", "compose_file": "services: {secret: x}"}])
        if self.command == "POST":
            if path == "/v1/chat/completions":
                if srv.head_quiet_s and not self._hold(srv.head_quiet_s):
                    return
                ident = json.loads(body).get("model")
                if not ident:  # as the real one does
                    return self._reply(400, {"error": {"message": "model: Field required"}})
                if srv.refuse:
                    return self._reply(srv.refuse[0], srv.refuse[1])
                with srv.lock:
                    srv.busy[ident] = srv.busy.get(ident, 0) + 1
                try:
                    return self._chat(body)
                finally:
                    with srv.lock:
                        srv.busy[ident] -= 1
            if path == "/v1/music/generate/wav":
                music = srv.music
                if music is None and srv.shelf and srv.shelf.plays(json.loads(body).get("model")):
                    music = hum("", json.loads(body)["config"]["seconds_total"])
                if music is None:
                    return self._reply(503, {"error": {"message": "No suitable model is currently running.",
                                                       "type": "service_unavailable"}})
                return self._reply(200, raw=music, ctype="audio/wav")
            if path == "/v1/audio/speech":
                return self._speech(body)
            if path.startswith("/api/v1/models/"):
                return self._reply(200, {"ok": True, "did": path})
        if self.command == "DELETE" and path.startswith("/api/v1/models/"):
            return self._reply(200, {"ok": True, "did": path})
        self._reply(404, {"error": "no such thing"})

    do_GET = do_POST = do_DELETE = _handle

    def _videos(self, path, body):  # as far as the Tiiny's documents go; the fields are guessed
        srv = self.server
        if self.command == "POST" and path == "/v1/videos":
            if srv.video is None or srv.video_503:
                return self._reply(503, {"error": {"message": "No suitable model is currently running.", "type": "service_unavailable"}})
            srv.video_looked = 0
            return self._reply(200, {"id": srv.video_id, "object": "video", "status": "queued", "progress": 0})
        if self.command == "GET" and path == "/v1/videos/video-1":
            if srv.video_stumbles:
                return self._reply(srv.video_stumbles.pop(0), {})
            srv.video_looked += 1
            done = srv.video_looked >= srv.video_looks
            return self._reply(200, {"id": "video-1", "status": srv.video_state if done else "in_progress", "progress": 100 if done else 40})
        if self.command == "GET" and path == "/v1/videos/video-1/content":
            if srv.video_content:
                return self._reply(srv.video_content, {"error": "gone"})
            if srv.video_cuts:
                return self._cut(*srv.video_cuts.pop(0))
            return self._reply(200, raw=srv.video, ctype="video/mp4")
        self._reply(404, {"error": "no such thing"})

    def _cut(self, upto: int, drip_s: float = 0, chunked: bool = False):
        """The film, but only its first bytes; or all the rest of them too, one at a time."""
        film = self.server.video
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "video/mp4")
        self.send_header(*(("Transfer-Encoding", "chunked") if chunked else ("Content-Length", str(len(film)))))
        self.end_headers()
        self.wfile.write((b"%x\r\n" % len(film) if chunked else b"") + film[:upto])
        for i in range(upto, len(film)) if drip_s else ():
            time.sleep(drip_s)
            try:
                self.wfile.write(film[i:i + 1])
            except OSError:
                return

    def _on_the_shelf(self, path):
        shelf = self.server.shelf
        if self.command == "GET":
            return {"/api/v1/models/": lambda: (200, {"object": "list", "data": shelf.models(self.path != path)}),
                    "/v1/models": lambda: (200, {"object": "list", "data": shelf.loaded()}),
                    "/api/v1/models/online_models": lambda: (200, shelf.store()),
                    "/api/v1/models/running": lambda: (200, {"running": shelf.running(), "pending": []}),
                    "/api/v1/npu/status": lambda: (200, shelf.npu(dict(self.server.busy)))}.get(path, lambda: None)()
        if not path.startswith("/api/v1/models/"):
            return None
        rest = unquote(path[len("/api/v1/models/"):])
        if self.command == "DELETE":
            return shelf.do("delete", rest)
        ident, _, what = rest.rpartition("/")
        return shelf.do(what, ident) if what in ("download", "start", "stop") else None

    def _chat(self, body: bytes):
        srv = self.server
        req = json.loads(body)
        if req.get("stream") is not True:
            return self._reply(400, {"error": "the gateway must stream"})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Transfer-Encoding", "chunked")
        if srv.close_header:
            self.send_header("Connection", "close")
            self.close_connection = True
        self.end_headers()
        self.wfile.flush()
        try:
            if srv.first_keepalive:
                self._chunk(b": keep-alive\n\n")
            self._wait(srv.quiet_s)

            def event(delta, finish=None):
                ev = {"choices": [{"index": 0, "finish_reason": finish, "delta": delta}],
                      "id": "chatcmpl-1", "model": "Pretend/Model-1", "object": "chat.completion.chunk"}
                self._chunk(b"data: " + json.dumps(ev).encode("utf-8") + b"\n\n")

            event({"role": "assistant", "content": None})
            for i, text in enumerate(srv.pieces):
                gate = srv.gates.get(i)
                while gate is not None and not gate.wait(srv.probe_s or 0.05):
                    if srv.probe_s:
                        self._chunk(b": keep-alive\n\n")
                event({"content": text})
                if srv.piece_s:
                    self._wait(srv.piece_s)
                if srv.die_after is not None and i + 1 >= srv.die_after:
                    self.connection.shutdown(2)
                    self.close_connection = True
                    return
            if srv.error_event:
                self._chunk(b"data: " + json.dumps({"error": srv.error_event}).encode() + b"\n\n")
            elif not srv.no_finish:
                event({}, "stop")
                self._chunk(b'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n')
                self._chunk(b"data: [DONE]\n\n")
            self.wfile.write(b"0\r\n\r\n")
        except (BrokenPipeError, ConnectionError):
            srv.closed.set()

    def _wait(self, seconds):
        threading.Event().wait(seconds)


# ---- stand-ins for the other minds: ACE-Step's API and the singing door -----------------------------------------------
def parse_multipart(content_type: str, body: bytes) -> dict:
    """{field name: (file name or None, bytes)} from a multipart/form-data body."""
    import email
    msg = email.message_from_bytes(b"Content-Type: " + content_type.encode("latin-1") + b"\r\n\r\n" + body)
    out = {}
    for part in msg.get_payload() or []:
        out[part.get_param("name", header="content-disposition")] = (
            part.get_filename(), part.get_payload(decode=True))
    return out


class _Mini(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, key: str):
        super().__init__(("127.0.0.1", 0), _MiniHandler)
        self.key = key
        self.requests = []  # (method, path, headers lowercase, body)
        self.stumbles = []  # (path prefix, code): answered once each, in order, instead; 0 hangs up
        self.lock = threading.Lock()

    def handle_error(self, request, client_address):
        pass

    @property
    def url(self) -> str:
        return "http://127.0.0.1:%d" % self.server_address[1]

    def stop(self) -> None:
        self.shutdown()
        self.server_close()

    def stumble(self, path):
        with self.lock:
            if self.stumbles and path.startswith(self.stumbles[0][0]):
                return self.stumbles.pop(0)[1]
        return None

    def answer(self, method, path, headers, body):  # (code, content type, bytes)
        return 404, "application/json", b"{}"


class _MiniHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _go(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n) if n else b""
        srv = self.server
        headers = {k.lower(): v for k, v in self.headers.items()}
        with srv.lock:
            srv.requests.append((self.command, self.path, headers, body))
        stumble = srv.stumble(self.path)
        if stumble == 0:
            self.connection.shutdown(socket.SHUT_RDWR)
            self.close_connection = True
            return
        if stumble:
            code, ctype, data = stumble, "text/html", b"<html>not now</html>"
        elif self.path != "/health" and headers.get("authorization") != "Bearer " + srv.key:
            code, ctype, data = 401, "application/json", b'{"error":"bad key"}'
        else:
            code, ctype, data = srv.answer(self.command, self.path, headers, body)
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = do_DELETE = _go


def _j(code, obj):
    return code, "application/json", json.dumps(obj).encode("utf-8")


class AceStandin(_Mini):
    """ACE-Step 1.5's API as docs/tiiny-api.md records it: /release_task, /query_result, /v1/audio."""

    def __init__(self, key: str):
        super().__init__(key)
        self.polls_needed = 1
        self.polls = 0
        self.fail = False
        self.audio = b"RIFF-ace-step-song"
        self.audio_type = "audio/wav"
        self.forms = []  # the parsed multipart of each /release_task

    def answer(self, method, path, headers, body):
        if path == "/health":
            return _j(200, {"data": {"status": "ok"}})
        if method == "POST" and path == "/release_task":
            self.forms.append(parse_multipart(headers.get("content-type", ""), body))
            if self.fail:
                return _j(500, {"error": "no"})
            return _j(200, {"code": 200, "data": {"task_id": "task-1", "status": "queued"}})
        if method == "POST" and path == "/query_result":
            self.polls += 1
            done = self.polls >= self.polls_needed
            result = json.dumps([{"file": "/v1/audio?path=%2Ftmp%2Fsong.wav"}]) if done else "[]"
            return _j(200, {"code": 200, "data": [{"task_id": "task-1", "status": 1 if done else 0, "result": result}]})
        if method == "GET" and path.startswith("/v1/audio?path="):
            return 200, self.audio_type, self.audio
        return _j(404, {})


class SingStandin(_Mini):
    """The singing door (seer/singing): make, job, file (m4a), delete."""
    JOB = "ab" * 16

    def __init__(self, key: str):
        super().__init__(key)
        self.polls_needed = 1
        self.polls = 0
        self.fail = False
        self.voice = b"m4a-pretend-voice"
        self.deleted = False

    def answer(self, method, path, headers, body):
        if path == "/health":
            return _j(200, {"error": "", "jobs": 0})
        if method == "POST" and path == "/v1/sing/make":
            return _j(202, {"job": self.JOB})
        if method == "GET" and path == "/v1/sing/job/" + self.JOB:
            self.polls += 1
            state = "failed" if self.fail else ("done" if self.polls >= self.polls_needed else "making")
            return _j(200, {"state": state, "error": "x" if self.fail else None, "seconds": 3.0, "job": self.JOB})
        if method == "GET" and path == "/v1/sing/file/%s.m4a" % self.JOB:
            return 200, "audio/mp4", self.voice
        if method == "DELETE" and path == "/v1/sing/file/" + self.JOB:
            self.deleted = True
            return _j(200, {"gone": self.JOB})
        return _j(404, {})


def start_mini(server: _Mini) -> _Mini:
    threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
    return server
