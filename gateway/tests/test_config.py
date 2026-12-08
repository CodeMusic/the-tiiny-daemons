import json
import os
import stat
import tempfile
import unittest

import support  # noqa: F401
from tiinygate import config
from tiinygate.config import Config, Mind


def sample():
    return Config(
        tiiny_url="http://tiiny.local:8080",
        tiiny_key="device-secret-key",
        port=8787,
        minds=[
            Mind("Home", "http://tiiny.local:8080", "k1", "big", "small", "voice", "openai", False),
            Mind("Music", "http://x", "k2", "", "", "", "acestep", True),
            Mind("Song", "http://y", "k3", "", "", "", "singing", True),
        ],
    )


class ConfigTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = os.path.join(self.tmp.name, "sub", "config.json")

    def test_round_trip(self):
        config.save(self.path, sample())
        self.assertEqual(config.load(self.path), sample())

    def test_file_is_0600_and_folder_0700(self):
        config.save(self.path, sample())
        if os.name == "nt":
            self.skipTest("modes are best effort on Windows")
        self.assertEqual(stat.S_IMODE(os.stat(self.path).st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(os.stat(os.path.dirname(self.path)).st_mode), 0o700)

    def test_unknown_mind_kind_refused(self):
        with self.assertRaises(ValueError):
            Mind("x", "u", "k", "", "", "", "telepathy", False)
        config.save(self.path, sample())
        with open(self.path) as f:
            data = json.load(f)
        data["minds"][0]["kind"] = "telepathy"
        with open(self.path, "w") as f:
            json.dump(data, f)
        with self.assertRaises(ValueError):
            config.load(self.path)

    def test_port_defaults_to_4710(self):
        config.save(self.path, sample())
        with open(self.path) as f:
            data = json.load(f)
        del data["port"]
        with open(self.path, "w") as f:
            json.dump(data, f)
        self.assertEqual(config.load(self.path).port, 4710)
        self.assertEqual(Config("u", "k").port, 4710)

    def test_default_path_is_in_home(self):
        self.assertTrue(config.DEFAULT_PATH.endswith(os.path.join(".tiiny-daemons", "config.json")))


if __name__ == "__main__":
    unittest.main()
