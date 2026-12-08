import json
import socket
import threading
import time
import unittest

import harness
import support  # noqa: F401
from harness import ALPHA_KEY, BETA_KEY
from tiinygate import minds, standin
from tiinygate.config import Config, Mind


def sse(obj) -> bytes:
    return b"data: " + json.dumps(obj).encode() + b"\n\n"


class Scanning(unittest.TestCase):
    """What counts as the first words of a stream."""

    def verdict(self, *chunks):
        scan, v = minds.Scan(), None
        for c in chunks:
            v = scan.feed(c) or v
        return v

    def test_keepalives_role_only_and_empty_deltas_are_not_words(self):
        self.assertIsNone(self.verdict(b": keep-alive\n\n", b": keep-alive\n\n"))
        self.assertIsNone(self.verdict(sse({"choices": [{"delta": {"role": "assistant", "content": None}}]})))
        self.assertIsNone(self.verdict(sse({"choices": [{"delta": {"content": ""}}]}), sse({"choices": [{"delta": {}}]})))
        self.assertIsNone(self.verdict(sse({"choices": []})))

    def test_content_and_thinking_text_are_words(self):
        self.assertEqual(self.verdict(sse({"choices": [{"delta": {"content": "Hi"}}]})), "words")
        self.assertEqual(self.verdict(sse({"choices": [{"delta": {"reasoning_content": "Hmm"}}]})), "words")
        self.assertEqual(self.verdict(sse({"choices": [{"delta": {"reasoning": "Hmm"}}]})), "words")
        self.assertEqual(self.verdict(sse({"choices": [{"delta": {"tool_calls": [{"index": 0}]}}]})), "words")

    def test_a_line_split_across_reads_is_still_read(self):
        raw = sse({"choices": [{"delta": {"content": "Hi"}}]})
        self.assertEqual(self.verdict(raw[:9], raw[9:20], raw[20:]), "words")

    def test_an_error_event_or_a_finish_before_any_words(self):
        self.assertEqual(self.verdict(sse({"error": {"message": "overloaded"}})), "error")
        self.assertEqual(self.verdict(sse({"choices": [{"delta": {}, "finish_reason": "stop"}]})), "words")
        self.assertEqual(self.verdict(b"data: [DONE]\n\n"), "words")


class Chain(unittest.TestCase):
    def setUp(self):
        self.minds = [
            Mind("Alpha", "http://a", "ka", think="a-think", quick="a-quick", speak="a-speak"),
            Mind("Beta", "http://b", "kb", think="b-think", leaves_home=True),
            Mind("Ace", "http://c", "kc", kind="acestep", leaves_home=True),
            Mind("Voice", "http://d", "kd", kind="singing"),
            Mind("Mute", "http://e", "ke", quick="m-quick"),
        ]
        self.cfg = Config(tiiny_url="http://t", tiiny_key="kt", minds=self.minds)

    def names(self, task, allow):
        return [t.name for t in minds.chain(self.cfg, task, allow)]

    def test_the_tiiny_is_first_and_a_mind_needs_a_model_for_the_task(self):
        self.assertEqual(self.names("think", "world"), ["tiiny", "Alpha", "Beta"])
        self.assertEqual(self.names("quick", "world"), ["tiiny", "Alpha", "Mute"])
        self.assertEqual(self.names("speak", "world"), ["tiiny", "Alpha"])

    def test_allow_tiiny_home_world(self):
        self.assertEqual(self.names("think", "tiiny"), ["tiiny"])
        self.assertEqual(self.names("think", "home"), ["tiiny", "Alpha"])
        self.assertEqual(self.names("think", "world"), ["tiiny", "Alpha", "Beta"])

    def test_an_unknown_allow_is_home_and_an_unknown_task_is_think(self):
        self.assertEqual(self.names("think", "anywhere"), ["tiiny", "Alpha"])
        self.assertEqual(self.names("think", None), ["tiiny", "Alpha"])
        self.assertEqual(self.names("dance", "home"), ["tiiny", "Alpha"])

    def test_each_target_carries_its_own_model_and_key(self):
        got = {t.name: t for t in minds.chain(self.cfg, "quick", "world")}
        self.assertEqual((got["Alpha"].model, got["Alpha"].key), ("a-quick", "ka"))
        self.assertEqual((got["tiiny"].model, got["tiiny"].key), ("", "kt"))
        self.assertNotIn("ka", repr(got["Alpha"]))  # a key never reaches a log or a traceback by its repr

    def test_no_key_shows_in_a_repr(self):
        cfg = Config(tiiny_url="http://t", tiiny_key="TIINYSECRET", minds=[Mind("M", "http://m", "MINDSECRET", think="x")])
        self.assertNotIn("SECRET", repr(cfg))

    def test_music_chain_holds_the_song_makers_in_order(self):
        self.assertEqual(self.names("music", "world"), ["Voice", "tiiny", "Ace"])
        self.assertEqual(self.names("music", "home"), ["Voice", "tiiny"])
        self.assertEqual(self.names("music", "tiiny"), ["tiiny"])


class Falling(harness.Home):
    # ---- the twelve of the brief that belong to the chain ----
    def test_tiiny_first(self):
        status, h, body = self.chat()
        self.assertEqual((status, h["x-mind"]), (200, "tiiny"))
        self.assertIn(b"Hel", body)
        self.assertEqual(self.alpha.requests, [])

    def test_refused_goes_home(self):
        self.tiiny.refuse = (503, {"error": {"message": "No suitable model is currently running."}})
        status, h, body = self.chat()
        self.assertEqual((status, h["x-mind"]), (200, "Alpha"))
        self.assertIn(b"Hel", body)
        self.assertEqual(len(self.tiiny.seen("/v1/chat/completions")), 1)

    def test_silent_20s_goes_home(self):  # 20 s is gate.first_byte_s, scaled to 0.4 s here
        self.tiiny.gates[0] = threading.Event()  # keep-alives and a role-only delta, then nothing
        self.addCleanup(self.tiiny.gates[0].set)
        t0 = time.monotonic()
        status, h, body = self.chat()
        took = time.monotonic() - t0
        self.assertEqual((status, h["x-mind"]), (200, "Alpha"))
        self.assertGreaterEqual(took, 0.35)  # headers were held until the answerer was chosen
        self.assertLess(took, 3)
        self.assertIn(b"Hel", body)

    def test_started_stream_never_restarts_elsewhere(self):
        gate = self.tiiny.gates[1] = threading.Event()
        threading.Timer(1.2, gate.set).start()  # silent for three times the limit, after its first words
        status, h, body = self.chat()
        self.assertEqual((status, h["x-mind"]), (200, "tiiny"))
        self.assertIn(b'"lo"', body)
        self.assertEqual(self.alpha.requests, [])
        self.tiiny.gates.clear()
        self.tiiny.pieces, self.tiiny.die_after = ["a", "b", "c"], 2
        status, h, body = self.chat()  # and a stream that breaks is a cut-off answer, not a second try
        self.assertEqual(h["x-mind"], "tiiny")
        self.assertIn(b'"error"', body)
        self.assertEqual(self.alpha.requests, [])

    def test_leaves_home_needs_world(self):
        self.tiiny.refuse = (503, {"error": "busy"})
        self.alpha.refuse = (503, {"error": "busy"})
        for headers in ({}, {"X-Allow": "home"}, {"X-Allow": "everywhere"}, {"X-Allow": ""}):
            self.assertEqual(self.chat(headers)[0], 503, headers)
        self.assertEqual(self.beta.requests, [])
        status, h, _ = self.chat({"X-Allow": "world"})
        self.assertEqual((status, h["x-mind"]), (200, "Beta"))

    def test_allow_tiiny_means_the_tiiny_only(self):
        self.tiiny.refuse = (503, {"error": "busy"})
        self.assertEqual(self.chat({"X-Allow": "tiiny"})[0], 503)
        self.assertEqual(self.alpha.requests, [])

    def test_x_mind_names_it(self):
        self.assertEqual(self.chat()[1]["x-mind"], "tiiny")
        self.assertEqual(self.chat({"X-Allow": "tiiny"})[1]["x-mind"], "tiiny")
        self.tiiny.refuse = (429, {"error": "busy"})
        self.assertEqual(self.chat()[1]["x-mind"], "Alpha")
        self.assertEqual(self.chat(stream=False)[1]["x-mind"], "Alpha")  # a joined answer carries it too
        self.alpha.refuse = (500, {"error": "x"})
        self.assertEqual(self.chat({"X-Allow": "world"})[1]["x-mind"], "Beta")

    def test_bad_request_400_is_not_retried(self):
        for code in (400, 413, 422):
            self.tiiny.refuse = (code, {"error": {"message": "your request is wrong"}})
            status, h, body = self.chat()
            self.assertEqual(status, code)
            self.assertNotIn("x-mind", h)
            self.assertIn(b"your request is wrong", body)
        self.assertEqual(self.alpha.requests, [])

    def test_mind_gets_its_own_key_never_the_tiinys(self):
        self.tiiny.refuse = (503, {"error": "busy"})
        self.chat()
        sent = self.alpha.requests[0]
        self.assertEqual(sent[2]["authorization"], "Bearer " + ALPHA_KEY)
        everything = json.dumps({k: v for k, v in sent[2].items()}) + sent[3].decode()
        self.assertNotIn(standin.KEY, everything)
        for r in self.tiiny.requests:
            self.assertNotIn(ALPHA_KEY, json.dumps(r[2]) + r[3].decode())
        self.assertNotIn(self.key, everything)  # nor the phone's

    # ---- the rest ----
    def test_a_busy_tiiny_that_only_keeps_alive_falls_back(self):
        self.tiiny.gates[0] = threading.Event()
        self.addCleanup(self.tiiny.gates[0].set)
        self.tiiny.probe_s = 0.02  # a keep-alive every 20 ms, for longer than the limit
        self.assertEqual(self.chat()[1]["x-mind"], "Alpha")

    def test_the_abandoned_connection_is_closed(self):
        self.tiiny.gates[0] = threading.Event()
        self.addCleanup(self.tiiny.gates[0].set)
        self.chat()
        self.assertTrue(self.tiiny.closed.wait(3), "the Tiiny was left holding the request")

    def test_unreachable_goes_home(self):
        self.tiiny.stop()
        self.assertEqual(self.chat()[1]["x-mind"], "Alpha")

    def test_the_gateways_own_key_refused_goes_home(self):
        self.tiiny.refuse = (401, {"error": "bad key"})
        self.assertEqual(self.chat()[1]["x-mind"], "Alpha")

    def test_an_error_event_before_any_words_goes_home(self):
        self.tiiny.error_event = {"message": "model crashed"}
        self.tiiny.pieces = []
        self.assertEqual(self.chat()[1]["x-mind"], "Alpha")

    def test_the_last_target_is_waited_on_and_headers_come_at_once(self):
        self.tiiny.gates[0] = threading.Event()
        self.addCleanup(self.tiiny.gates[0].set)
        threading.Timer(1.2, self.tiiny.gates[0].set).start()  # three times the limit
        c = self.conn()
        c.request("POST", "/v1/chat/completions", body=json.dumps({"stream": True, "messages": []}),
                  headers={"Authorization": "Bearer " + self.key, "X-Allow": "tiiny"})
        t0 = time.monotonic()
        r = c.getresponse()
        self.assertLess(time.monotonic() - t0, 0.8)  # nobody to fall back to: the answerer is known now
        self.assertEqual(r.getheader("X-Mind"), "tiiny")
        self.assertIn(b"Hel", r.read())
        self.assertEqual(self.alpha.requests, [])

    def test_the_mind_is_asked_with_its_own_model_and_without_tiiny_only_fields(self):
        self.tiiny.refuse = (503, {"error": "busy"})
        self.chat({"X-Task": "quick"}, thinking_enabled=False, temperature=0.2, evil_field=1)
        got = json.loads(self.alpha.requests[0][3])
        self.assertEqual(got["model"], "alpha-quick")
        self.assertNotIn("thinking_enabled", got)
        self.assertNotIn("evil_field", got)
        self.assertEqual((got["temperature"], got["stream"], got["messages"][0]["content"]), (0.2, True, "hi"))
        sent_to_tiiny = json.loads(self.tiiny.requests[0][3])  # the Tiiny still gets the request as the phone made it
        self.assertEqual((sent_to_tiiny["model"], sent_to_tiiny["thinking_enabled"]), ("phone-model", False))
        self.chat({"X-Task": "bogus"})
        self.assertEqual(json.loads(self.alpha.requests[1][3])["model"], "alpha-think")

    def test_all_refused_says_what_the_last_one_said(self):
        self.tiiny.refuse = (503, {"error": "tiiny busy"})
        self.alpha.refuse = (429, {"error": "alpha busy"})
        status, h, body = self.chat()
        self.assertEqual(status, 429)
        self.assertIn(b"alpha busy", body)

    def test_nobody_reachable_is_502(self):
        self.tiiny.stop()
        self.alpha.stop()
        self.assertEqual(self.chat()[0], 502)

    def test_a_phone_that_hangs_up_while_the_gateway_chooses_frees_the_tiiny(self):
        self.gate.first_byte_s = 5
        self.tiiny.gates[0] = threading.Event()
        self.addCleanup(self.tiiny.gates[0].set)
        c = self.conn()
        c.request("POST", "/v1/chat/completions", body=json.dumps({"stream": True}),
                  headers={"Authorization": "Bearer " + self.key})
        time.sleep(0.3)
        c.sock.shutdown(socket.SHUT_RDWR)
        c.close()
        self.assertTrue(self.tiiny.closed.wait(3), "the Tiiny was left holding the request")
        self.assertTrue(self.wait_for(lambda: any("hangup" in l for l in self.log)), self.log)
        self.assertEqual(self.alpha.requests, [])

    def test_the_log_names_who_answered_and_holds_no_key_or_words(self):
        self.tiiny.refuse = (503, {"error": "busy"})
        self.chat(messages=[{"role": "user", "content": "purple-zebra-secret-words"}])
        text = "\n".join(self.log)
        self.assertEqual(len(self.log), 1, self.log)
        self.assertIn("via=Alpha", text)
        for secret in (ALPHA_KEY, BETA_KEY, standin.KEY, self.key, "purple-zebra-secret-words", "Hello"):
            self.assertNotIn(secret, text)

    def test_a_reply_that_is_not_a_stream_is_not_taken(self):
        # 200 with JSON where a stream was asked for: a different mind is better than a garbled answer
        self.tiiny.refuse = (200, {"choices": []})
        self.assertEqual(self.chat()[1]["x-mind"], "Alpha")


class Speaking(harness.Home):
    def test_tiiny_first(self):
        status, h, body = self.speak()
        self.assertEqual((status, h["x-mind"], body), (200, "tiiny", self.tiiny.speech))
        self.assertEqual(h["content-type"], "audio/wav")
        self.assertEqual(self.alpha.requests, [])
        sent = json.loads(self.tiiny.requests[0][3])  # the Tiiny gets the request as the phone made it
        self.assertEqual((sent["model"], sent["voice"], sent["instructions"]), ("phone-voice", "daemon-voice", "a small clear voice"))

    def test_refused_goes_home_with_its_own_key_model_and_no_tiiny_only_voice_fields(self):
        self.tiiny.speech_refuse = (503, {"error": {"message": "No suitable model is currently running."}})
        status, h, body = self.speak({"X-Task": "think"})  # the route decides the task: X-Task is ignored
        self.assertEqual((status, h["x-mind"], body), (200, "Alpha", b"RIFF-alpha-voice"))
        sent = self.alpha.requests[0]
        self.assertEqual(sent[1], "/v1/audio/speech")
        self.assertEqual(sent[2]["authorization"], "Bearer " + ALPHA_KEY)
        got = json.loads(sent[3])
        self.assertEqual(got, {"model": "alpha-speak", "input": "hello there"})  # no voice recipe, no instructions
        self.assertNotIn(standin.KEY, json.dumps(sent[2]))
        self.speak(voice="nova", response_format="mp3", speed=1.2)
        self.assertEqual(json.loads(self.alpha.requests[1][3]),
                         {"model": "alpha-speak", "input": "hello there", "voice": "nova", "response_format": "mp3", "speed": 1.2})

    def test_nothing_for_20s_goes_home_and_the_one_left_is_closed(self):  # 20 s is first_byte_s, 0.4 s here
        self.tiiny.speech_quiet_s = 1.0
        t0 = time.monotonic()
        status, h, body = self.speak()
        self.assertEqual((status, h["x-mind"]), (200, "Alpha"))
        self.assertGreaterEqual(time.monotonic() - t0, 0.35)
        self.assertTrue(self.tiiny.closed.wait(3), "the Tiiny was left holding the request")

    def test_the_last_one_left_is_waited_on(self):
        self.tiiny.speech_quiet_s = 1.0  # more than twice the limit
        status, h, body = self.speak({"X-Allow": "tiiny"})
        self.assertEqual((status, h["x-mind"], body), (200, "tiiny", self.tiiny.speech))

    def test_never_restarts_after_the_first_audio_byte(self):
        self.tiiny.speech_cut = True
        try:
            status, h, body = self.speak()
        except Exception:  # the phone sees the answer cut short
            status = h = None
        self.assertEqual(self.alpha.requests, [])

    def test_leaves_home_needs_world(self):
        self.tiiny.speech_refuse = (503, {"error": "busy"})
        self.alpha.speech_refuse = (503, {"error": "busy"})
        for headers in ({}, {"X-Allow": "home"}, {"X-Allow": "nonsense"}):
            self.assertEqual(self.speak(headers)[0], 503, headers)
        self.assertEqual(self.beta.requests, [])
        status, h, body = self.speak({"X-Allow": "world"})
        self.assertEqual((status, h["x-mind"], body), (200, "Beta", b"RIFF-beta-voice"))
        self.alpha.requests.clear()
        self.assertEqual(self.speak({"X-Allow": "tiiny"})[0], 503)
        self.assertEqual(self.alpha.requests, [])

    def test_a_bad_request_is_not_retried_and_a_refusal_has_no_x_mind(self):
        self.tiiny.speech_refuse = (400, {"error": {"message": "your request is wrong"}})
        status, h, body = self.speak()
        self.assertEqual(status, 400)
        self.assertNotIn("x-mind", h)
        self.assertEqual(self.alpha.requests, [])

    def test_unreachable_goes_home_and_nobody_is_502(self):
        self.tiiny.stop()
        self.assertEqual(self.speak()[1]["x-mind"], "Alpha")
        self.alpha.stop()
        self.assertEqual(self.speak()[0], 502)

    def test_the_gateways_own_key_refused_goes_home(self):
        self.tiiny.speech_refuse = (401, {"error": "bad key"})
        self.assertEqual(self.speak()[1]["x-mind"], "Alpha")

    def test_a_phone_that_hangs_up_while_choosing_frees_the_tiiny(self):
        self.gate.first_byte_s = 5
        self.tiiny.speech_quiet_s = 0.8
        c = self.conn()
        c.request("POST", "/v1/audio/speech", body=json.dumps({"input": "x"}),
                  headers={"Authorization": "Bearer " + self.key})
        time.sleep(0.3)
        c.sock.shutdown(socket.SHUT_RDWR)
        c.close()
        self.assertTrue(self.tiiny.closed.wait(3), self.log)
        self.assertTrue(self.wait_for(lambda: any("hangup" in l for l in self.log)), self.log)
        self.assertEqual(self.alpha.requests, [])

    def test_the_log_names_who_spoke_and_holds_no_words(self):
        self.tiiny.speech_refuse = (503, {"error": "busy"})
        self.speak(input="purple-zebra-secret-words")
        text = "\n".join(self.log)
        self.assertIn("via=Alpha", text)
        for secret in (ALPHA_KEY, standin.KEY, self.key, "purple-zebra-secret-words"):
            self.assertNotIn(secret, text)

    def test_a_body_that_is_not_json_is_400(self):
        self.assertEqual(self.ask("POST", "/v1/audio/speech", b"nope")[0], 400)
        self.assertEqual(self.tiiny.requests, [])


class Status(harness.Home):
    def test_ok_means_it_answered_a_quick_check(self):
        self.beta.stop()
        status, _, body = self.ask("GET", "/status")
        got = {m["name"]: m for m in json.loads(body)["minds"]}
        self.assertEqual(status, 200)
        self.assertIs(got["Alpha"]["ok"], True)
        self.assertIs(got["Beta"]["ok"], False)
        self.assertIs(got["Ace"]["ok"], True)  # its /health
        self.assertIs(got["Voice"]["ok"], True)
        self.assertIs(got["Beta"]["leavesHome"], True)
        self.assertIs(got["Ace"]["music"], True)
        self.assertNotIn(ALPHA_KEY, body.decode())

    def test_a_mind_that_never_answers_cannot_hold_status_up(self):
        dead = socket.socket()
        dead.bind(("127.0.0.1", 0))
        dead.listen(5)  # connects, then says nothing
        self.addCleanup(dead.close)
        self.cfg.minds.append(Mind("Stuck", "http://127.0.0.1:%d" % dead.getsockname()[1], "k", think="x"))
        t0 = time.monotonic()
        _, _, body = self.ask("GET", "/status")
        self.assertLess(time.monotonic() - t0, 3.5)
        got = {m["name"]: m for m in json.loads(body)["minds"]}
        self.assertIs(got["Stuck"]["ok"], False)
        self.assertIs(got["Alpha"]["ok"], True)

    def test_recently_reached_counts(self):
        now = [1000.0]
        health = minds.Health(now=lambda: now[0], recent_s=600)
        self.assertFalse(health.recent("Beta"))
        health.reached("Beta")
        now[0] += 599
        self.assertTrue(health.recent("Beta"))
        now[0] += 2
        self.assertFalse(health.recent("Beta"))

    def test_a_mind_that_answered_a_chat_is_ok_though_its_check_fails(self):
        self.beta.stop()  # cannot be checked now
        self.gate.health.reached("Beta")
        got = {m["name"]: m for m in json.loads(self.ask("GET", "/status")[2])["minds"]}
        self.assertIs(got["Beta"]["ok"], True)


if __name__ == "__main__":
    unittest.main()
