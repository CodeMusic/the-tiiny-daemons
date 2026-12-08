import unittest

import support  # noqa: F401
from tiinygate import routes


class MatchTests(unittest.TestCase):
    def test_every_row_of_the_api(self):
        rows = [
            ("GET", "/health", "open"), ("POST", "/pair", "open"),
            ("GET", "/status", "chat"),
            ("POST", "/v1/chat/completions", "chat"), ("POST", "/v1/audio/speech", "chat"),
            ("POST", "/jobs/song", "chat"), ("GET", "/jobs/abc-123", "chat"), ("GET", "/jobs/abc-123/file", "chat"),
            ("GET", "/commands", "chat"), ("POST", "/commands/c1/run", "chat"),
            ("GET", "/tiiny/models", "chat"), ("GET", "/tiiny/store", "chat"), ("GET", "/tiiny/npu", "chat"),
            ("GET", "/tiiny/agents", "chat"), ("GET", "/tiiny/connectors", "chat"),
            ("POST", "/tiiny/models/Qwen/Qwen3.6-35B-A3B/download", "owner"),
            ("POST", "/tiiny/models/Qwen/Qwen3.6-35B-A3B/start", "owner"),
            ("POST", "/tiiny/models/solo-model/stop", "owner"),
            ("DELETE", "/tiiny/models/Qwen/Qwen3.6-35B-A3B", "owner"),
        ]
        for method, path, kind in rows:
            r = routes.match(method, path)
            self.assertIsNotNone(r, (method, path))
            self.assertEqual(r.kind, kind, (method, path))

    def test_a_job_and_its_file_are_told_apart(self):
        self.assertEqual(routes.match("GET", "/jobs/abc-123").args, ("abc-123",))
        self.assertEqual(routes.match("GET", "/jobs/abc-123/file").args, ("abc-123", "file"))
        self.assertEqual(routes.match("POST", "/jobs/song").args, ())

    def test_model_id_is_one_or_two_clean_parts(self):
        ok = ["a", "a/b", "A.b-c_d/E.f", "Qwen/Qwen3.6-35B-A3B", "%51wen/x"]
        bad = ["", "/a", "a/", "a/b/c", ".a", "a/.b", "..", "../x", "a b", "a/..", "-a", "a\\b", "a%00b"]
        for mid in ok:
            self.assertIsNotNone(routes.match("POST", "/tiiny/models/%s/start" % mid), mid)
        for mid in bad:
            self.assertIsNone(routes.match("POST", "/tiiny/models/%s/start" % mid), mid)

    def test_unlisted_and_wrong_method(self):
        for method, path in [
            ("POST", "/api/v1/sys/shutdown/"), ("POST", "/api/v1/sys/reboot/"), ("GET", "/api/v1/models/"),
            ("POST", "/api/v1/account/change_password"), ("GET", "/v1/config/telegram"),
            ("GET", "/tiiny/../api/v1/sys/reboot/"), ("POST", "/tiiny/models/%2e%2e%2fx/start"),
            ("POST", "/tiiny/models/..%2fx/start"), ("POST", "/tiiny/models/x/start/"),
            ("GET", "/health/"), ("POST", "/health"), ("GET", "/pair"), ("PUT", "/status"),
            ("GET", "/tiiny/models/x"), ("POST", "/tiiny/models"), ("GET", "/jobs/song"),
            ("GET", "/jobs/a/b/file"), ("GET", "/tiiny/connectors\x00"), ("GET", "/tiiny/connectors%00"),
            ("GET", "/tiiny/connectors%ff"), ("GET", "//health"),
        ]:
            self.assertIsNone(routes.match(method, path), (method, path))

    def test_query_is_ignored_and_path_is_unquoted_once(self):
        self.assertEqual(routes.match("GET", "/status?x=1").name, "status")
        self.assertIsNone(routes.match("POST", "/tiiny/models/%252e%252e%252fx/start"))

    def test_upstream_paths(self):
        self.assertEqual(routes.upstream_path(routes.match("DELETE", "/tiiny/models/A/b")), "/api/v1/models/A/b")
        self.assertEqual(routes.upstream_path(routes.match("POST", "/tiiny/models/A/b/stop")), "/api/v1/models/A/b/stop")
        self.assertEqual(routes.upstream_path(routes.match("GET", "/tiiny/store")), "/api/v1/models/online_models")


if __name__ == "__main__":
    unittest.main()
