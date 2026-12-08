import contextlib
import io
import json
import socket
import threading
import time
import unittest

import harness
import support  # noqa: F401
from harness import ALPHA_KEY, BETA_KEY
from tiinygate import minds, standin, upstream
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

    def test_a_chat_only_phone_never_reaches_a_mind_that_leaves_home(self):
        self.tiiny.refuse = self.alpha.refuse = (503, {"error": "busy"})
        self.tiiny.speech_refuse = self.alpha.speech_refuse = (503, {"error": "busy"})
        for ask in (self.chat, self.speak):
            for allow in ("world", " World "):
                self.assertEqual(ask({"X-Allow": allow}, key=self.other_key)[0], 503)
        self.assertEqual(self.beta.requests, [])
        self.alpha.refuse = None  # but one at home, yes
        status, h, _ = self.chat({"X-Allow": "world"}, key=self.other_key)
        self.assertEqual((status, h["x-mind"]), (200, "Alpha"))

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

    # ---- no model named: the one that is loaded ----
    def nameless(self, headers=None, **req):
        return self.ask("POST", "/v1/chat/completions", dict(messages=[{"role": "user", "content": "hi"}], stream=True, **req), headers)

    def models_asked(self):
        return [json.loads(r[3])["model"] for r in self.tiiny.seen("/v1/chat/completions")]

    def test_with_no_model_named_the_loaded_one_is(self):
        for req in ({}, {"model": ""}, {"model": None}):
            status, h, body = self.nameless(**req)
            self.assertEqual((status, h["x-mind"]), (200, "tiiny"), req)
            self.assertIn(b"Hel", body)
        self.assertEqual(self.models_asked(), ["Pretend/Model-1"] * 3)
        self.assertEqual(len(self.tiiny.seen("/v1/models")), 1)  # remembered for a moment
        self.assertEqual({r[0] for r in self.tiiny.requests if r[1] != "/v1/chat/completions"}, {"GET"})

    def test_what_is_remembered_is_soon_looked_for_again(self):
        self.gate.loaded.keep_s = 0
        self.nameless()
        self.tiiny.loaded = [{"id": "Pretend/Other", "supports_chat": True}]
        self.nameless()
        self.assertEqual(self.models_asked(), ["Pretend/Model-1", "Pretend/Other"])

    def test_a_refusal_forgets_what_was_remembered(self):
        self.nameless()
        self.tiiny.refuse = (503, {"error": "gone"})
        self.assertEqual(self.nameless()[1]["x-mind"], "Alpha")
        self.tiiny.refuse, self.tiiny.loaded = None, [{"id": "Pretend/Other"}]
        self.nameless()
        self.assertEqual(self.models_asked()[-1], "Pretend/Other")

    def test_the_model_the_phone_names_is_the_one_asked(self):
        self.chat()
        self.assertEqual(self.models_asked(), ["phone-model"])
        self.assertEqual(self.tiiny.seen("/v1/models"), [])

    def test_a_loaded_model_that_cannot_chat_is_passed_over(self):
        self.tiiny.loaded = [{"id": "Pretend/Voice", "supports_chat": False}, {"id": 7}, "x", {"id": "Pretend/Talks"}]
        self.nameless()
        self.assertEqual(self.models_asked(), ["Pretend/Talks"])

    def test_with_nothing_loaded_the_next_mind_is_asked_and_nothing_is_started(self):
        for loaded in ([], [{"id": "Pretend/Voice", "supports_chat": False}], None):  # None: the list itself makes no sense
            self.tiiny.loaded = loaded
            status, h, body = self.nameless()
            self.assertEqual((status, h["x-mind"]), (200, "Alpha"), loaded)
            self.assertEqual(self.nameless({"X-Allow": "tiiny"})[0], 502, loaded)
        self.assertEqual({(r[0], r[1]) for r in self.tiiny.requests}, {("GET", "/v1/models")})
        self.assertIn("tiiny:nomodel", "\n".join(self.logged(1)))

    def test_a_tiiny_that_will_not_say_what_is_loaded_is_left_like_any_silent_one(self):
        self.tiiny.models_quiet_s = 2
        t0 = time.monotonic()
        self.assertEqual(self.nameless()[1]["x-mind"], "Alpha")
        self.assertLess(time.monotonic() - t0, 1.5)
        time.sleep(2)
        self.assertEqual(self.tiiny.seen("/v1/chat/completions"), [])  # let go of, it is not asked later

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
        text = "\n".join(self.logged(1))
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
        self.assertEqual(got, {"model": "alpha-speak", "input": "hello there", "voice": "alloy"})  # no recipe, no instructions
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
        text = "\n".join(self.logged(1))
        self.assertIn("via=Alpha", text)
        for secret in (ALPHA_KEY, standin.KEY, self.key, "purple-zebra-secret-words"):
            self.assertNotIn(secret, text)

    def test_a_body_that_is_not_json_is_400(self):
        self.assertEqual(self.ask("POST", "/v1/audio/speech", b"nope")[0], 400)
        self.assertEqual(self.tiiny.requests, [])


class FixRound1(harness.Home):
    # ---- 1. the last target is committed to, not dropped ----
    def test_a_last_target_that_holds_its_headers_is_committed_to_with_keepalives(self):
        self.gate.commit_s, self.gate.keepalive_s = 0.3, 0.2
        self.tiiny.head_quiet_s = 1.5  # accepts, then says nothing at all for longer than the commit wait
        c = self.conn()
        c.request("POST", "/v1/chat/completions", body=json.dumps({"stream": True, "messages": []}),
                  headers={"Authorization": "Bearer " + self.key, "X-Allow": "tiiny"})
        t0 = time.monotonic()
        r = c.getresponse()
        self.assertLess(time.monotonic() - t0, 1.0)  # headers are out before the Tiiny has answered
        self.assertEqual((r.status, r.getheader("X-Mind")), (200, "tiiny"))
        body = r.read()
        self.assertIn(b": keep-alive", body)  # the gateway's own, while it waited
        self.assertIn(b"Hel", body)
        self.assertEqual(self.alpha.requests, [])

    def test_a_refusal_after_committing_is_an_error_in_the_stream(self):
        self.gate.commit_s = 0.3
        self.tiiny.head_quiet_s = 0.8
        self.tiiny.refuse = (503, {"error": {"message": "No suitable model is currently running."}})
        status, h, body = self.chat({"X-Allow": "tiiny"})
        self.assertEqual((status, h["x-mind"]), (200, "tiiny"))
        self.assertIn(b'"error"', body)
        self.assertIn(b"503", body)
        self.assertNotIn(b"Hello", body)

    def test_a_committed_wait_has_a_limit_of_its_own(self):
        self.gate.commit_s, self.gate.wait_on_s = 0.3, 0.8
        self.tiiny.head_quiet_s = 6
        t0 = time.monotonic()
        status, h, body = self.chat({"X-Allow": "tiiny"})
        self.assertLess(time.monotonic() - t0, 3.5)
        self.assertIn(b'"error"', body)

    # ---- 2. out of time is not the same as last ----
    def targets(self, *names_and_servers):
        return [minds.Target(n, "openai", s.url, standin.KEY if s is self.tiiny else
                             {id(self.alpha): harness.ALPHA_KEY, id(self.beta): harness.BETA_KEY}.get(id(s), "k"), "m")
                for n, s in names_and_servers]

    def test_a_target_out_of_time_that_refuses_fast_hands_on_to_the_next(self):
        healthy = standin.start(key="k")
        self.addCleanup(healthy.stop)
        self.tiiny.gates[0] = threading.Event()  # the first is silent for its whole turn
        self.addCleanup(self.tiiny.gates[0].set)
        self.alpha.refuse = (503, {"error": "busy"})
        self.beta.refuse = (503, {"error": "busy"})
        targets = self.targets(("one", self.tiiny), ("two", self.alpha), ("three", self.beta), ("four", healthy))
        target, stream = minds.run(targets, {"stream": True, "messages": []}, 0.3, budget_s=0.5, commit_s=0.3)
        self.addCleanup(stream.close)
        self.assertEqual(target.name, "four")
        got = b""
        while b"Hel" not in got:  # the last one is not scanned for words: its keep-alives come first
            piece = stream.read()
            self.assertTrue(piece)
            got += piece
        self.assertEqual(len(self.alpha.requests), 1)
        self.assertEqual(len(self.beta.requests), 1)

    def test_choosing_is_held_under_one_deadline(self):
        self.alpha.gates[0] = threading.Event()  # every target is silent
        self.addCleanup(self.alpha.gates[0].set)
        targets = self.targets(*[("t%d" % i, self.alpha) for i in range(5)])
        t0 = time.monotonic()
        target, stream = minds.run(targets, {"stream": True, "messages": []}, 0.3, budget_s=0.5, commit_s=0.2,
                                   final_s=1.0)
        self.addCleanup(stream.close)
        self.assertLess(time.monotonic() - t0, 1.5)  # 0.3 + 0.2: then the one in hand is committed to
        self.assertEqual(target.name, "t1")

    # ---- 3. a malformed key is a failed target, never a traceback ----
    def test_a_key_with_a_newline_is_a_failed_target_not_a_traceback(self):
        self.minds[0].key = "bad\nkey-SECRET"
        self.tiiny.refuse = (503, {"error": "busy"})
        err = io.StringIO()
        t0 = time.monotonic()
        with contextlib.redirect_stderr(err):
            status, h, body = self.chat({"X-Allow": "world"})
            time.sleep(0.3)
        self.assertEqual((status, h["x-mind"]), (200, "Beta"))
        self.assertLess(time.monotonic() - t0, 1.5)  # not the 20 s of a silent one
        self.assertEqual(err.getvalue(), "")
        self.assertNotIn("SECRET", "\n".join(self.logged(1)))

    def test_ask_turns_a_bad_key_or_url_into_an_upstream_error_without_the_key(self):
        for base, key in (("http://127.0.0.1:9", "bad\nkey-SECRET"), ("http://127.0.0.1:99999x", "key-SECRET"),
                          ("http://[::1", "key-SECRET")):
            with self.assertRaises(upstream.UpstreamError) as cm:
                upstream.ask(base, key, "GET", "/x", timeout=1)
            self.assertNotIn("SECRET", str(cm.exception))
            self.assertTrue(cm.exception.__suppress_context__ and cm.exception.__cause__ is None)

    # ---- 4. a speech mind that wants a voice ----
    def test_a_voice_is_always_sent_and_a_mind_that_still_refuses_the_body_is_not_the_end(self):
        self.tiiny.speech_refuse = (503, {"error": "busy"})
        self.alpha.speech_refuse = (400, {"error": {"message": "voice is required"}})
        status, h, body = self.speak({"X-Allow": "world"})
        self.assertEqual((status, h["x-mind"], body), (200, "Beta", b"RIFF-beta-voice"))
        self.assertEqual(json.loads(self.alpha.requests[0][3])["voice"], "alloy")
        self.assertEqual(json.loads(self.beta.requests[0][3])["voice"], "alloy")
        self.alpha.speech_refuse = (422, {"error": "bad"})
        self.assertEqual(self.speak({"X-Allow": "world"})[1]["x-mind"], "Beta")

    def test_the_last_mind_that_says_400_to_speech_is_relayed_and_the_tiiny_400_is_not_retried(self):
        self.tiiny.speech_refuse = (503, {"error": "busy"})
        self.alpha.speech_refuse = (400, {"error": {"message": "mind says no"}})
        status, _, body = self.speak()
        self.assertEqual((status, b"mind says no" in body), (400, True))
        self.tiiny.speech_refuse = (400, {"error": "yours"})
        self.alpha.requests.clear()
        self.assertEqual(self.speak()[0], 400)
        self.assertEqual(self.alpha.requests, [])


class FixRound2(harness.Home):
    def test_a_pending_mind_that_never_answers_is_not_marked_reached(self):
        self.tiiny.refuse = (503, {"error": "busy"})
        self.alpha.head_quiet_s = 6  # accepts, never replies in time
        self.gate.commit_s, self.gate.wait_on_s = 0.3, 0.8
        status, h, body = self.chat()
        self.assertEqual((status, h["x-mind"]), (200, "Alpha"))
        self.assertIn(b'"error"', body)
        self.assertFalse(self.gate.health.recent("Alpha"))

    def test_a_pending_mind_that_answers_late_is_marked_reached(self):
        self.tiiny.refuse = (503, {"error": "busy"})
        self.alpha.head_quiet_s = 0.8
        self.gate.commit_s = 0.3
        status, h, body = self.chat()
        self.assertIn(b"Hel", body)
        self.assertTrue(self.gate.health.recent("Alpha"))

    def test_a_pending_mind_that_refuses_late_is_not_marked_reached(self):
        self.tiiny.refuse = (503, {"error": "busy"})
        self.alpha.head_quiet_s, self.alpha.refuse = 0.8, (503, {"error": "busy"})
        self.gate.commit_s = 0.3
        self.assertIn(b'"error"', self.chat()[2])
        self.assertFalse(self.gate.health.recent("Alpha"))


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
        self.assertIs(got["Ace"]["sings"], False)
        self.assertIs(got["Voice"]["sings"], True)  # a singing door: a verse at a time, and the voice alone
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
