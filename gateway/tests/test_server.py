import contextlib
import unittest.mock
import http.client
import io
import json
import os
import socket
import tempfile
import threading
import time
import unittest

import support  # noqa: F401
from tiinygate import server, standin
from tiinygate.config import Config, Mind
from tiinygate.jobs import Jobs
from tiinygate.phones import Phones


class Door(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.tiiny = standin.start()
        self.addCleanup(self.tiiny.stop)
        self.phones = Phones(os.path.join(self.tmp.name, "phones.json"))
        self.minds = [Mind("Home", "http://127.0.0.1:9", "mindkey", think="m", kind="openai"),
                      Mind("Song", "http://127.0.0.1:9", "mindkey", kind="acestep", leaves_home=True)]
        self.cfg = Config(tiiny_url=self.tiiny.url, tiiny_key=standin.KEY, port=0, minds=self.minds)
        self.log = []
        self.gate = server.make(self.cfg, self.phones, log=self.log.append, jobs=Jobs(os.path.join(self.tmp.name, "jobs")))
        threading.Thread(target=self.gate.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        self.addCleanup(self._stop_gate)
        self.port = self.gate.server_address[1]
        self.chat_key = self.pair("chat")
        self.owner_key = self.pair("owner")

    def _stop_gate(self):
        self.gate.shutdown()
        self.gate.server_close()

    def pair(self, kind):
        return self.phones.pair(self.phones.code(kind), "Test " + kind)[0]

    def conn(self, timeout=5):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        self.addCleanup(c.close)
        return c

    def call(self, method, path, body=None, key=None):
        c = self.conn()
        headers = {}
        if key:
            headers["Authorization"] = "Bearer " + key
        if body is not None:
            body = body if isinstance(body, bytes) else json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        c.request(method, path, body=body, headers=headers)
        r = c.getresponse()
        data = r.read()
        return r.status, data

    def jcall(self, *a, **k):
        status, data = self.call(*a, **k)
        return status, json.loads(data)

    def wait_for(self, what, timeout=5):
        end = time.time() + timeout
        while not what() and time.time() < end:
            time.sleep(0.02)
        return what()

    def logged(self, n, timeout=5):
        """The log once it holds n lines: the gateway writes a request's line just after the reply is finished, so a
        test that has read a reply must wait for the line rather than assume it is there."""
        end = time.time() + timeout
        while len(self.log) < n and time.time() < end:
            time.sleep(0.02)
        return list(self.log)


class OpenRoutes(Door):
    def test_health(self):
        self.assertEqual(self.jcall("GET", "/health"), (200, {"gateway": "tiiny-daemons", "version": 1}))

    def test_pair_gives_a_working_key(self):
        code = self.phones.code("chat")
        status, got = self.jcall("POST", "/pair", {"code": code, "name": "Anna"})
        self.assertEqual((status, got["kind"]), (200, "chat"))
        self.assertEqual(self.jcall("GET", "/status", key=got["key"])[0], 200)

    def test_wrong_code_403_then_429_after_ten(self):
        for _ in range(10):
            self.assertEqual(self.call("POST", "/pair", {"code": "WRONGWRO", "name": "x"})[0], 403)
        self.assertEqual(self.call("POST", "/pair", {"code": "WRONGWRO", "name": "x"})[0], 429)
        good = self.phones.code("chat")  # blocked even for a right code, until the window passes
        self.assertEqual(self.call("POST", "/pair", {"code": good, "name": "x"})[0], 429)

    def test_pair_needs_code_and_name_as_text(self):
        self.assertEqual(self.call("POST", "/pair", b"nope")[0], 400)
        self.assertEqual(self.call("POST", "/pair", {"code": 5})[0], 400)
        self.assertEqual(self.call("POST", "/pair", {"code": "ABCDEFGH", "name": 5})[0], 400)


class Keys(Door):
    def test_no_key_gets_401(self):
        for method, path in [("GET", "/status"), ("POST", "/v1/chat/completions"), ("GET", "/tiiny/models"),
                             ("GET", "/jobs/x"), ("GET", "/commands"), ("DELETE", "/tiiny/models/a")]:
            self.assertEqual(self.call(method, path, b"{}" if method == "POST" else None)[0], 401, path)
        self.assertEqual(self.call("GET", "/status", key="not-a-key")[0], 401)
        self.assertEqual(self.tiiny.requests, [])

    def test_chat_phone_gets_403_on_owner_routes(self):
        for method, path in [("POST", "/tiiny/models/A/b/download"), ("POST", "/tiiny/models/A/start"),
                             ("POST", "/tiiny/models/A/stop"), ("DELETE", "/tiiny/models/A/b")]:
            self.assertEqual(self.call(method, path, key=self.chat_key)[0], 403, path)
        self.assertEqual(self.tiiny.requests, [])

    def test_owner_reaches_owner_routes_with_the_tiiny_key(self):
        cases = [("POST", "/tiiny/models/Qwen/Q1/download", "/api/v1/models/Qwen/Q1/download"),
                 ("POST", "/tiiny/models/Qwen/Q1/start", "/api/v1/models/Qwen/Q1/start"),
                 ("POST", "/tiiny/models/Q1/stop", "/api/v1/models/Q1/stop"),
                 ("DELETE", "/tiiny/models/Qwen/Q1", "/api/v1/models/Qwen/Q1")]
        for method, path, up in cases:
            status, got = self.jcall(method, path, key=self.owner_key)
            self.assertEqual((status, got["did"]), (200, up))
            seen = self.tiiny.requests[-1]
            self.assertEqual((seen[0], seen[1]), (method, up))
            self.assertEqual(seen[2]["authorization"], "Bearer " + standin.KEY)

    def test_wrong_keys_are_429_after_ten_and_a_good_key_always_passes(self):
        for i in range(10):
            self.assertEqual(self.call("GET", "/status", key="wrong-%d" % i)[0], 401)
        for key in ("wrong-again", None):
            c = self.conn()
            c.request("GET", "/status", headers={"Authorization": "Bearer " + key} if key else {})
            r = c.getresponse()
            said = json.loads(r.read())
            self.assertEqual((r.status, r.getheader("Retry-After")), (429, "600"))
            self.assertNotEqual(said, {"error": "no valid key"})
        for key in (self.owner_key, self.chat_key):
            self.assertEqual(self.call("GET", "/status", key=key)[0], 200)
        code = self.phones.code("chat")  # and pairing has a count of its own
        self.assertEqual(self.call("POST", "/pair", {"code": code, "name": "x"})[0], 200)

    def test_wrong_keys_never_keep_more_than_a_handful_of_times_or_make_the_wait_longer(self):
        now = [1000.0]
        self.gate.limiter.now = lambda: now[0]
        for i in range(60):
            self.call("GET", "/status", key="wrong-%d" % i)
            now[0] += 1
        kept = self.gate.limiter
        self.assertLessEqual(len(kept._failures), 2)
        self.assertLessEqual(sum(len(q) for q in kept._failures.values()), 10)
        now[0] = 1000.0 + 9 + 601
        self.assertEqual(self.call("GET", "/status", key="wrong")[0], 401)

    def test_phones_file_unreadable_fails_closed(self):
        with open(self.phones.path, "w") as f:
            f.write("{ this is not json")
        status, _ = self.jcall("GET", "/status", key=self.owner_key)
        self.assertEqual(status, 401)
        self.assertEqual(self.jcall("GET", "/status", key=self.owner_key)[1], {"error": "gateway cannot check phones"},
                         "and not the words that make the app forget its key: the file may be put back")
        self.assertEqual(self.call("POST", "/pair", {"code": "ABCDEFGH", "name": "x"})[0], 503)
        self.assertEqual(self.jcall("GET", "/health")[0], 200)
        text = "\n".join(self.logged(6))
        self.assertIn("phones unreadable", text)
        self.assertEqual(text.count(self.phones.path), 1, "one plain line for the owner, not one a request")
        self.assertIn("no phone can get in", text)
        with open(self.phones.path) as f:
            self.assertEqual(f.read(), "{ this is not json")
        self.assertNotIn(self.owner_key, text)
        self.assertEqual(self.tiiny.requests, [])


class Refused(Door):
    def test_refused(self):
        paths = [("POST", "/api/v1/sys/shutdown/"), ("POST", "/api/v1/sys/reboot/"),
                 ("POST", "/api/v1/account/change_password"), ("GET", "/v1/config/telegram"),
                 ("GET", "/tiiny/../api/v1/sys/reboot/"), ("POST", "/tiiny/models/%2e%2e%2fx/start"),
                 ("POST", "/api/v1/models/unload_all"), ("GET", "/v1/mcp/servers")]
        for key in (self.owner_key, self.chat_key, None):
            for method, path in paths:
                self.assertEqual(self.call(method, path, b"{}" if method == "POST" else None, key=key)[0], 404, path)
        self.assertEqual(self.tiiny.requests, [])

    def test_unlisted_paths_are_not_logged(self):
        self.call("GET", "/secret-%s" % "zebra", key=self.owner_key)
        self.assertEqual(len(self.logged(1)), 1)
        self.assertNotIn("zebra", "\n".join(self.log))


class Tiiny(Door):
    def test_each_listed_read_reaches_the_right_path(self):
        for route, up in [("models", "/api/v1/models/?including_downloading=true"), ("store", "/api/v1/models/online_models"),
                          ("npu", "/api/v1/npu/status"), ("agents", "/api/services")]:
            self.assertEqual(self.call("GET", "/tiiny/" + route, key=self.chat_key)[0], 200, route)
            self.assertEqual(len(self.tiiny.seen(up)), 1, up)

    def test_nothing_of_the_phone_is_forwarded(self):
        c = self.conn()
        c.request("GET", "/tiiny/models", headers={"Authorization": "Bearer " + self.chat_key, "X-Phone-Secret": "abc",
                                                   "Cookie": "a=b", "X-Forwarded-For": "1.2.3.4"})
        c.getresponse().read()
        sent = self.tiiny.requests[-1][2]
        self.assertEqual(sent["authorization"], "Bearer " + standin.KEY)
        for h in ("x-phone-secret", "cookie", "x-forwarded-for"):
            self.assertNotIn(h, sent)
        self.assertNotIn(self.chat_key, json.dumps(sent))

    def test_connector_secrets_stripped(self):
        status, got = self.jcall("GET", "/tiiny/connectors", key=self.chat_key)
        self.assertEqual(status, 200)
        self.assertEqual(got, {"connectors": [{"name": "discord", "connected": False},
                                              {"name": "telegram", "connected": True}]})
        self.assertEqual(self.tiiny.requests[-1][2]["host"], standin.CONNECTOR_HOST)

    def test_agents_lose_their_compose_file(self):
        status, got = self.jcall("GET", "/tiiny/agents", key=self.chat_key)
        self.assertEqual(got, [{"id": "tiinymusic", "status": "stopped"}])

    def test_tiiny_down_is_502(self):
        self.tiiny.stop()
        self.assertEqual(self.call("GET", "/tiiny/models", key=self.chat_key)[0], 502)
        self.assertEqual(self.call("POST", "/v1/chat/completions", {"stream": True}, key=self.chat_key)[0], 502)

    def test_speech_passes_through(self):
        status, data = self.call("POST", "/v1/audio/speech", {"input": "hi"}, key=self.chat_key)
        self.assertEqual((status, data), (200, self.tiiny.speech))

    def test_status(self):
        status, got = self.jcall("GET", "/status", key=self.owner_key)
        self.assertEqual(status, 200)
        self.assertEqual(got["kind"], "owner")
        self.assertIs(got["tiiny"], True)
        self.assertEqual(got["minds"], [
            {"name": "Home", "ok": False, "leavesHome": False, "think": True, "speak": False, "music": False, "sings": False},
            {"name": "Song", "ok": False, "leavesHome": True, "think": False, "speak": False, "music": True, "sings": False}])  # nobody home at :9
        self.assertNotIn("mindkey", json.dumps(got))

    def test_status_when_tiiny_is_down(self):
        self.tiiny.stop()
        self.assertIs(self.jcall("GET", "/status", key=self.chat_key)[1]["tiiny"], False)

    def test_a_gateway_with_no_commands(self):  # as `demo` runs: they have tests of their own in test_commands.py
        self.assertEqual(self.jcall("GET", "/commands", key=self.chat_key), (200, {"commands": []}))
        self.assertEqual(self.call("POST", "/commands/c1/run", {"text": "go"}, key=self.owner_key)[0], 404)
        self.assertEqual(self.call("POST", "/commands/c1/run", {"text": "go"})[0], 401)


class Chat(Door):
    def chat(self, **req):
        c = self.conn()
        body = dict(model="x", messages=[{"role": "user", "content": "hi"}], **req)
        # X-Allow: tiiny, so the Tiiny is the one target left and the gateway keeps the phone warm for it (with another
        # mind to fall back to, the gateway holds the headers while it chooses: test_minds.py)
        c.request("POST", "/v1/chat/completions", body=json.dumps(body),
                  headers={"Authorization": "Bearer " + self.chat_key, "X-Allow": "tiiny"})
        return c.getresponse()

    def test_chat_streams(self):
        self.tiiny.gates[1] = threading.Event()
        self.addCleanup(self.tiiny.gates[1].set)
        r = self.chat(stream=True)
        self.assertEqual(r.status, 200)
        self.assertIn("text/event-stream", r.getheader("Content-Type"))
        seen = b""
        while b"Hel" not in seen:  # the stand-in is still holding its second piece
            seen += r.fp.readline()
        self.tiiny.gates[1].set()
        seen += r.read()
        self.assertIn(b'"lo"', seen)
        self.assertIn(b"[DONE]", seen)
        self.assertNotIn(b"keep-alive", seen)  # the Tiiny's own are not forwarded

    def test_the_tiiny_is_always_asked_for_a_stream_with_its_own_key(self):
        for req in ({"stream": False}, {}, {"stream": True}):
            self.chat(**req).read()
        sent = [json.loads(r[3]) for r in self.tiiny.seen("/v1/chat/completions")]
        self.assertEqual([s["stream"] for s in sent], [True, True, True])
        self.assertEqual(sent[0]["messages"][0]["content"], "hi")

    def test_no_stream_asked_gets_one_joined_answer(self):
        r = self.chat(stream=False)
        got = json.loads(r.read())
        self.assertEqual(r.status, 200)
        self.assertEqual(got["object"], "chat.completion")
        self.assertEqual(got["choices"][0]["message"]["content"], "Hello")
        self.assertEqual(got["choices"][0]["finish_reason"], "stop")
        self.assertEqual(got["usage"]["completion_tokens"], 2)

    def test_gateway_keeps_the_phone_warm_while_the_tiiny_is_silent(self):
        self.gate.keepalive_s, self.gate.poll_s = 0.2, 0.05
        self.tiiny.first_keepalive, self.tiiny.probe_s, self.tiiny.quiet_s = False, None, 1.0
        r = self.chat(stream=True)
        first = r.fp.readline()
        self.assertEqual(first, b": keep-alive\n")
        rest = r.read()
        self.assertIn(b"Hel", rest)

    def test_joined_answer_is_kept_warm_with_whitespace(self):
        self.gate.keepalive_s, self.gate.poll_s = 0.2, 0.05
        self.tiiny.first_keepalive, self.tiiny.probe_s, self.tiiny.quiet_s = False, None, 0.8
        body = self.chat(stream=False).read()
        self.assertTrue(body.startswith(b" "))
        self.assertEqual(json.loads(body)["choices"][0]["message"]["content"], "Hello")

    def test_phone_hanging_up_closes_the_request_to_the_tiiny_without_a_traceback(self):
        self.gate.poll_s = 0.05
        gate = self.tiiny.gates[1] = threading.Event()
        self.addCleanup(gate.set)
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            c = self.conn()
            c.request("POST", "/v1/chat/completions", body=json.dumps({"stream": True}),
                      headers={"Authorization": "Bearer " + self.chat_key})
            sock = c.sock
            r = c.getresponse()
            while b"Hel" not in r.fp.readline():
                pass
            sock.shutdown(socket.SHUT_RDWR)
            c.close()
            self.assertTrue(self.tiiny.closed.wait(5), "the Tiiny's request stayed open")
            deadline = time.time() + 5
            while not any("hangup" in l for l in self.log) and time.time() < deadline:
                time.sleep(0.02)
        self.assertEqual(err.getvalue(), "")
        self.assertTrue(any("hangup" in l for l in self.log), self.log)

    def test_bad_chat_body_is_400(self):
        self.assertEqual(self.call("POST", "/v1/chat/completions", b"nope", key=self.chat_key)[0], 400)
        self.assertEqual(self.call("POST", "/v1/chat/completions", b"[1]", key=self.chat_key)[0], 400)

    def test_the_gateways_own_key_refused_is_502_not_the_phones_fault(self):
        other = standin.start(key="another-key")
        self.addCleanup(other.stop)
        self.cfg.tiiny_url = other.url
        self.assertEqual(self.call("POST", "/v1/chat/completions", {"stream": True}, key=self.chat_key)[0], 502)
        self.assertEqual(self.call("GET", "/tiiny/models", key=self.chat_key)[0], 502)


class Limits(Door):
    def raw(self, head: bytes) -> bytes:
        s = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        self.addCleanup(s.close)
        s.sendall(head)
        out = b""
        while b"\r\n\r\n" not in out:
            piece = s.recv(4096)
            if not piece:
                break
            out += piece
        return out

    def test_body_over_16MB_413(self):
        head = ("POST /v1/chat/completions HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer %s\r\n"
                "Content-Length: %d\r\n\r\n" % (self.chat_key, 16 * 1024 * 1024 + 1)).encode()
        self.assertTrue(self.raw(head).startswith(b"HTTP/1.1 413"))
        self.assertEqual(self.tiiny.requests, [])

    def test_chunked_request_is_411(self):
        head = ("POST /v1/chat/completions HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer %s\r\n"
                "Transfer-Encoding: chunked\r\n\r\n" % self.chat_key).encode()
        self.assertTrue(self.raw(head).startswith(b"HTTP/1.1 411"))

    def test_over_limit_is_not_told_to_the_unkeyed(self):
        head = b"POST /v1/chat/completions HTTP/1.1\r\nHost: x\r\nContent-Length: 99999999\r\n\r\n"
        self.assertTrue(self.raw(head).startswith(b"HTTP/1.1 401"))


class Log(Door):
    def test_log_has_no_key_or_words(self):
        words = "purple-zebra-secret-words"
        self.call("POST", "/v1/chat/completions", {"stream": True, "messages": [{"role": "user", "content": words}]},
                  key=self.chat_key)
        self.call("POST", "/pair", {"code": "WRONGWRO", "name": "Zed-Name"})
        self.call("GET", "/status?key=%s" % self.chat_key, key=self.chat_key)
        self.call("GET", "/tiiny/models", key=self.owner_key)
        text = "\n".join(self.logged(4))
        self.assertEqual(len(self.log), 4, self.log)  # one line a request
        for secret in (words, self.chat_key, self.owner_key, standin.KEY, "Zed-Name", "WRONGWRO", "Hello"):
            self.assertNotIn(secret, text)
        self.assertIn("POST chat 200 chat", self.log[0])


class FixRound1(Door):
    def post_chat(self, **req):
        c = self.conn(timeout=10)
        c.request("POST", "/v1/chat/completions", body=json.dumps(dict(req)),
                  headers={"Authorization": "Bearer " + self.chat_key})
        c.my_sock = c.sock  # getresponse() lets go of it when the answer will close the connection
        return c, c.getresponse()

    # 1
    def test_joined_answer_is_kept_warm_while_tokens_flow(self):
        self.gate.keepalive_s, self.gate.poll_s = 0.3, 0.2
        self.tiiny.pieces, self.tiiny.piece_s = ["x"] * 40, 0.05  # a piece every 50 ms for 2 s
        self.tiiny.first_keepalive, self.tiiny.probe_s = False, None
        c, r = self.post_chat(stream=False)
        body = r.read()
        lead = len(body) - len(body.lstrip(b" "))
        self.assertGreaterEqual(lead, 3, "no keep-alive beat while tokens flowed")
        self.assertEqual(json.loads(body)["choices"][0]["message"]["content"], "x" * 40)

    def test_joined_hangup_noticed_while_tokens_flow(self):
        self.gate.keepalive_s, self.gate.poll_s = 0.5, 0.2
        self.tiiny.pieces, self.tiiny.piece_s = ["x"] * 200, 0.05
        self.tiiny.first_keepalive, self.tiiny.probe_s = False, None
        c, r = self.post_chat(stream=False)
        time.sleep(0.3)
        c.my_sock.shutdown(socket.SHUT_RDWR)
        c.close()
        self.assertTrue(self.tiiny.closed.wait(4), "the Tiiny's request ran on after the hang-up")
        self.assertTrue(self.wait_for(lambda: any("hangup" in l for l in self.log)), self.log)

    # 2
    def test_hangup_closes_upstream_that_answered_connection_close(self):
        self.gate.poll_s = 0.05
        self.tiiny.close_header = True
        gate = self.tiiny.gates[1] = threading.Event()
        self.addCleanup(gate.set)
        c, r = self.post_chat(stream=True)
        while b"Hel" not in r.fp.readline():
            pass
        c.my_sock.shutdown(socket.SHUT_RDWR)
        c.close()
        self.assertTrue(self.tiiny.closed.wait(4), "upstream stayed open after the hang-up")

    # 3
    def test_cut_off_stream_says_so(self):
        self.tiiny.pieces, self.tiiny.die_after = ["x", "x", "x", "x"], 3
        c, r = self.post_chat(stream=True)
        body = r.read()
        self.assertIn(b'"error"', body)
        self.assertNotIn(b"[DONE]", body)
        self.assertTrue(self.wait_for(lambda: any("cut off" in l for l in self.log)), self.log)

    def test_cut_off_joined_answer_is_an_error_not_a_stop(self):
        self.tiiny.pieces, self.tiiny.die_after = ["x", "x", "x", "x"], 3
        c, r = self.post_chat(stream=False)
        got = json.loads(r.read())
        self.assertIn("error", got)
        self.assertNotIn("stop", json.dumps(got))
        self.assertTrue(self.wait_for(lambda: any("cut off" in l for l in self.log)), self.log)

    def test_clean_end_with_no_finish_is_a_cut_off_too(self):
        self.tiiny.no_finish = True
        got = json.loads(self.post_chat(stream=False)[1].read())
        self.assertIn("error", got)
        self.assertNotIn("choices", got)

    def test_in_stream_error_event_is_an_error(self):
        self.tiiny.error_event = {"message": "model fell over"}
        got = json.loads(self.post_chat(stream=False)[1].read())
        self.assertIn("error", got)
        body = self.post_chat(stream=True)[1].read()
        self.assertIn(b"model fell over", body)

    # 4
    def test_a_stalled_caller_is_cut_loose(self):
        with unittest.mock.patch.object(server.Handler, "timeout", 0.5):
            s = socket.create_connection(("127.0.0.1", self.port), timeout=4)
            self.addCleanup(s.close)
            s.sendall(b"GET /health HTTP/1.1\r\nHost: x\r\nContent-Length: 16000000\r\n\r\nab")
            t0 = time.time()
            try:
                while s.recv(4096):
                    pass
            except socket.timeout:
                self.fail("still waiting after 4 s")
            self.assertLess(time.time() - t0, 3)

    def test_handler_has_a_socket_timeout(self):
        self.assertTrue(0 < (server.Handler.timeout or 0) <= 60)

    def test_open_routes_take_only_a_small_body(self):
        head = b"GET /health HTTP/1.1\r\nHost: x\r\nContent-Length: 100000\r\n\r\n"
        s = socket.create_connection(("127.0.0.1", self.port), timeout=4)
        self.addCleanup(s.close)
        s.sendall(head)
        self.assertTrue(s.recv(100).startswith(b"HTTP/1.1 413"))

    # 5
    def test_device_serial_and_pci_address_are_dropped(self):
        status, data = self.call("GET", "/tiiny/npu", key=self.chat_key)
        text = data.decode()
        self.assertEqual(status, 200)
        for gone in ("SN-FAKE-0001", "0000:3b:00.0", '"sn"', "pci"):
            self.assertNotIn(gone, text)
        self.assertEqual(json.loads(text)["devices"][0]["mem_total_mb"], 49024.0)


if __name__ == "__main__":
    unittest.main()
