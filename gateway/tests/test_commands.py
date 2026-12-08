import json
import multiprocessing
import os
import stat
import threading
import unittest

import support  # noqa: F401
from commands_home import CommandsHome, wait_until
from tiinygate import commands
from tiinygate.commands import Command, Commands, Rule, first, fits

CASES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "shared", "command_cases.json")


def command(words="cat", test="contains", **kw):
    kw.setdefault("id", "c1")
    kw.setdefault("name", "Cat")
    kw.setdefault("action", "script")
    return Command(rules=[Rule(test, words)], **kw)


class Matching(unittest.TestCase):
    def test_every_shared_case(self):
        with open(CASES, encoding="utf-8") as f:
            cases = json.load(f)
        self.assertGreater(len(cases), 40)
        for case in cases:
            with self.subTest(case=case):
                c = Command(id="c", name="c", match=case["match"], rules=[Rule(**r) for r in case["rules"]], action="script")
                self.assertEqual(fits(c, case["text"]), case["rest"])

    def test_first_wins(self):
        a, b = command(id="a"), command(id="b")
        self.assertEqual(first([a, b], "a cat sat"), (a, "a sat"))
        self.assertEqual(first([b, a], "a cat sat"), (b, "a sat"))
        self.assertEqual(first([command("dog", id="d"), b], "cat"), (b, ""))
        self.assertIsNone(first([a, b], "dog"))
        self.assertIsNone(first([], "cat"))

    def test_one_that_is_off_is_passed_over(self):
        a, b = command(id="a", on=False), command(id="b")
        self.assertEqual(first([a, b], "cat")[0], b)

    def test_owner_command_before_builtin(self):
        # The phone gives the owner's list and then its own built-in ones; the order given is the order tried.
        mine, builtin = command("sing", "starts", id="mine"), command("sing", "starts", id="builtin")
        self.assertIs(first([mine] + [builtin], "sing for me")[0], mine)

    def test_a_new_command_asks_first_and_is_the_owners(self):
        c = command()
        self.assertEqual((c.on, c.match, c.confirm, c.who, c.fields), (True, "any", True, "owner", {}))
        self.assertTrue(commands.parse({"id": "x", "name": "n", "rules": [], "action": "a"}).confirm)
        self.assertEqual(commands.parse({"id": "x", "name": "n", "rules": [], "action": "a"}).who, "owner")

    def test_what_is_not_a_command_is_refused(self):
        good = {"id": "x", "name": "n", "rules": [{"test": "is", "words": "w"}], "action": "a", "fields": {"k": "v"}}
        commands.parse(good)
        for key, bad in [("id", "../x"), ("id", 5), ("id", "x\n"), ("name", ""), ("name", 5), ("name", "x" * 500), ("rules", "no"), ("rules", [5]),
                         ("rules", [{"test": "regex", "words": "w"}]), ("rules", [{"test": "is", "words": 5}]),
                         ("rules", [{"test": "is", "words": "w" * 1000}]), ("rules", [{"test": "is", "words": "w"}] * 100),
                         ("match", "some"), ("match", []), ("confirm", "no"), ("on", 1), ("who", "anyone"), ("who", {}), ("action", ""),
                         ("fields", []), ("fields", {"k": 5})]:
            with self.subTest(key=key, bad=bad), self.assertRaises(ValueError):
                commands.parse(dict(good, **{key: bad}))
        for bad in (None, [], "x"):
            with self.assertRaises(ValueError):
                commands.parse(bad)


def _add_in_child(path, n):
    store = Commands(path)
    for i in range(10):
        store.save(command(id="c%d-%d" % (n, i)))


class Keeping(CommandsHome):
    def test_kept_privately_and_read_back(self):
        c = command(fields={"script": "x.py"}, confirm=False, who="everyone")
        self.store.save(c)
        self.assertEqual(Commands(self.path).list(), [c])
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(os.stat(self.path).st_mode), 0o600)

    def test_no_file_is_no_commands(self):
        self.assertEqual(self.store.list(), [])

    def test_change_move_turn_off_and_remove(self):
        for i in "abc":
            self.store.save(command(id=i))
        self.store.move("c", -1)
        self.assertEqual([c.id for c in self.store.list()], ["a", "c", "b"])
        self.store.move("a", -1)  # already first
        self.store.move("b", 1)  # already last
        self.assertEqual([c.id for c in self.store.list()], ["a", "c", "b"])
        self.store.set_on("c", False)
        self.assertFalse(self.store.list()[1].on)
        self.store.save(command(id="c", name="New"), new=False)
        self.assertEqual([(c.id, c.name) for c in self.store.list()][1], ("c", "New"))
        self.store.remove("a")
        self.assertEqual([c.id for c in self.store.list()], ["c", "b"])
        for change in (lambda: self.store.remove("zz"), lambda: self.store.move("zz", 1),
                       lambda: self.store.set_on("zz", True), lambda: self.store.save(command(id="zz"), new=False)):
            self.assertRaises(KeyError, change)

    def test_an_unreadable_file_is_never_overwritten(self):
        for text in ("{ nope", "", "[]", '{"commands": 5}', '{"commands": {}}', '{"commands": ""}', '{"commands": null}', '{"commands": [{"id": "a"}]}', '{"commands": [{"id": ["a"]}]}', "[" * 100000):
            with open(self.path, "w") as f:
                f.write(text)
            self.assertRaises(commands.Unreadable, self.store.list)
            for change in (lambda: self.store.save(command()), lambda: self.store.remove("a"),
                           lambda: self.store.move("a", 1), lambda: self.store.set_on("a", True)):
                self.assertRaises(commands.Unreadable, change)
            with open(self.path) as f:
                self.assertEqual(f.read(), text)

    def test_bytes_that_are_not_text_are_unreadable(self):
        with open(self.path, "wb") as f:
            f.write(b"\xff\xfe\x00")
        self.assertRaises(commands.Unreadable, self.store.list)

    def test_two_with_one_id_are_unreadable(self):
        self.store.save(command(id="a"))
        with open(self.path) as f:
            data = json.load(f)
        data["commands"] *= 2
        with open(self.path, "w") as f:
            json.dump(data, f)
        self.assertRaises(commands.Unreadable, self.store.list)

    def test_two_processes_lose_nothing(self):
        ctx = multiprocessing.get_context("spawn")
        kids = [ctx.Process(target=_add_in_child, args=(self.path, n)) for n in range(2)]
        for k in kids:
            k.start()
        for k in kids:
            k.join(30)
        self.assertEqual(len(self.store.list()), 20)

    def test_there_is_a_most(self):
        self.addCleanup(setattr, commands, "MAX_COMMANDS", commands.MAX_COMMANDS)
        commands.MAX_COMMANDS = 1
        self.store.save(command(id="a"))
        self.assertRaises(ValueError, self.store.save, command(id="b"))


class FromAPhone(CommandsHome):
    def setUp(self):
        super().setUp()
        self.script("hello.py", "print('hello')")
        self.ran = os.path.join(self.tmp.name, "ran")
        self.script("mark.py", "open(%r, 'a').write('x')" % self.ran)

    def test_a_phone_sees_those_it_may_use_and_never_the_fields(self):
        a = self.add("movie night", fields={"script": "hello.py"})
        b = self.add("hello", fields={"script": "hello.py"}, who="everyone", confirm=False)
        self.add("off", fields={"script": "hello.py"}, on=False, who="everyone")
        shown = lambda c, confirm: {"id": c["id"], "name": c["name"], "match": "any", "rules": c["rules"], "confirm": confirm}
        self.assertEqual(self.phone("GET", "/commands"), (200, {"commands": [shown(a, True), shown(b, False)]}))
        self.assertEqual(self.phone("GET", "/commands", key=self.chat), (200, {"commands": [shown(b, False)]}))
        self.assertNotIn("hello.py", json.dumps(self.phone("GET", "/commands")[1]))

    def test_run(self):
        c = self.add(fields={"script": "hello.py"})
        job = self.run_command(c, "Go now")
        self.assertEqual((job["state"], job["kind"], job["text"], job["error"]), ("done", "command", "hello", None))

    def test_chat_phone_cannot_run_owner_command(self):
        c = self.add(fields={"script": "mark.py"})
        status, _ = self.phone("POST", "/commands/%s/run" % c["id"], {"text": "go", "daemon": ""}, self.chat)
        self.assertEqual(status, 403)
        c = self.add("all", fields={"script": "mark.py"}, who="everyone")
        self.assertFalse(os.path.exists(self.ran))
        self.assertEqual(self.run_command(c, "all", key=self.chat)["state"], "done")
        self.assertTrue(os.path.exists(self.ran))

    def test_run_refused_when_text_does_not_fit(self):
        c = self.add("movie night", fields={"script": "mark.py"})
        for text in ("good morning", "", "movie nights", "please movie night"):
            self.assertEqual(self.phone("POST", "/commands/%s/run" % c["id"], {"text": text, "daemon": ""})[0], 409, text)
        self.assertFalse(os.path.exists(self.ran))

    def test_unknown_off_or_without_its_action_is_not_there(self):
        self.assertEqual(self.phone("POST", "/commands/nope/run", {"text": "go"})[0], 404)
        c = self.add(fields={"script": "mark.py"}, on=False)
        self.assertEqual(self.phone("POST", "/commands/%s/run" % c["id"], {"text": "go"})[0], 404)
        self.store.save(command("go", id="gone", action="no_such_action"))
        self.assertEqual(self.phone("POST", "/commands/gone/run", {"text": "go"})[0], 404)
        self.assertEqual(self.phone("GET", "/commands")[1], {"commands": []})

    def test_what_is_sent_is_checked_and_bounded(self):
        c = self.add(fields={"script": "hello.py"})
        path = "/commands/%s/run" % c["id"]
        for body in (b"no", b"[]", b"{}", b"[" * 60000, {"text": 5}, {"text": "go", "daemon": 5}, {"text": "go " + "x" * 5000}):
            self.assertEqual(self.phone("POST", path, body)[0], 400)
        status, _, _ = self.raw(self.gate_port, "POST", path, headers={"Authorization": "Bearer " + self.owner, "Content-Length": "100000"})
        self.assertEqual(status, 413)

    def test_the_name_is_data_bounded_and_cleaned(self):
        self.script("echo.py", "import sys; sys.stdout.write(ascii(sys.stdin.read()))")
        c = self.add(fields={"script": "echo.py"})
        job = self.run_command(c, "go \ud800\x07on", "A\x00\x1b\u202e\n\ud800b" + "c" * 200)
        got = json.loads(eval(job["text"]))
        self.assertEqual(got, {"text": "go on", "rest": "on", "daemon": "Ab" + "c" * 38})

    def test_a_command_changed_while_it_waits_does_not_run(self):
        held, go = threading.Event(), threading.Event()
        self.addCleanup(go.set)
        from tiinygate.jobs import Result
        self.jobs.start("command", lambda r: (held.set(), go.wait(10), Result())[2], "f" * 64)
        self.assertTrue(held.wait(5))
        c = self.add(fields={"script": "mark.py"})
        job = self.phone("POST", "/commands/%s/run" % c["id"], {"text": "go"})[1]
        self.assertEqual(job["state"], "queued")
        self.assertEqual(self.on_page("POST", "/api/on", {"id": c["id"], "on": False})[0], 200)
        go.set()
        self.assertTrue(wait_until(lambda: self.phone("GET", "/jobs/" + job["id"])[1]["state"] == "failed"))
        self.assertIn("changed", self.phone("GET", "/jobs/" + job["id"])[1]["error"])
        self.assertFalse(os.path.exists(self.ran))

    def waiting(self, then, who="owner", key=None):
        """Ask for mark.py while another command runs, do something, let it go on; the job as it ended (None: not ours now)."""
        from tiinygate.jobs import Result
        held, go = threading.Event(), threading.Event()
        self.addCleanup(go.set)
        self.jobs.start("command", lambda r: (held.set(), go.wait(10), Result())[2], "f" * 64)
        self.assertTrue(held.wait(5))
        c = self.add(fields={"script": "mark.py"}, who=who)
        phone = self.phones.check(key or self.owner)
        status, job = self.phone("POST", "/commands/%s/run" % c["id"], {"text": "go"}, key)
        self.assertEqual((status, job["state"]), (202, "queued"))
        then()
        go.set()
        self.assertTrue(wait_until(lambda: self.jobs.get(job["id"], phone.key_hash)["state"] in ("done", "failed")))
        return self.jobs.get(job["id"], phone.key_hash)

    def change_phones(self, change):
        with open(self.phones.path) as f:
            data = json.load(f)
        change(data)
        with open(self.phones.path, "w") as f:
            json.dump(data, f)

    def test_a_phone_revoked_while_it_waits_runs_nothing(self):
        for who, name, key in (("owner", "Owner phone", self.owner), ("everyone", "Chat phone", self.chat)):
            self.assertEqual(self.waiting(lambda: self.phones.revoke(name), who, key)["state"], "failed")
        self.assertFalse(os.path.exists(self.ran))

    def test_a_phone_no_longer_an_owners_runs_no_owners_command(self):
        def demote(data):
            for p in data["phones"]:
                p["kind"] = "chat"
        self.assertEqual(self.waiting(lambda: self.change_phones(demote))["state"], "failed")
        self.assertFalse(os.path.exists(self.ran))

    def test_phones_that_cannot_be_read_run_nothing(self):
        self.assertEqual(self.waiting(lambda: self.change_phones(lambda d: d.clear() or d.update(phones=5)))["state"], "failed")
        self.assertFalse(os.path.exists(self.ran))

    def test_a_phone_still_paired_runs_what_waited(self):
        self.assertEqual(self.waiting(lambda: self.phones.revoke("Chat phone"))["state"], "done")
        self.assertTrue(os.path.exists(self.ran))

    def test_too_many_waiting(self):
        go = threading.Event()
        self.addCleanup(go.set)
        from tiinygate.jobs import Result
        for _ in range(4):
            self.jobs.start("command", lambda r: (go.wait(10), Result())[1], "f" * 64)
        c = self.add(fields={"script": "hello.py"})
        self.assertEqual(self.phone("POST", "/commands/%s/run" % c["id"], {"text": "go"})[0], 429)

    def test_an_unreadable_file_means_none_run(self):
        c = self.add(fields={"script": "mark.py"})
        with open(self.path, "w") as f:
            f.write("{ nope")
        self.assertEqual(self.phone("GET", "/commands")[0], 503)
        self.assertEqual(self.phone("POST", "/commands/%s/run" % c["id"], {"text": "go"})[0], 503)
        self.assertFalse(os.path.exists(self.ran))

    def test_the_log_holds_no_words_and_no_key(self):
        c = self.add("zebra", fields={"script": "hello.py"})
        self.run_command(c, "zebra crossing", "Pip")
        self.on_page("POST", "/api/try", {"text": "zebra stripes"})
        self.phone("GET", "/commands")
        self.assertTrue(wait_until(lambda: any("GET commands" in x for x in self.log)))
        said = "\n".join(self.log)
        for secret in ("zebra", "crossing", "stripes", "Pip", self.owner, self.page.token, "hello.py"):
            self.assertNotIn(secret, said)


if __name__ == "__main__":
    unittest.main()
