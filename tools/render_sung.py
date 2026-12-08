#!/usr/bin/env python3
"""render_sung.py -- have the daemons' own songs sung, ahead of time, for the app to carry (C-794, Task 15).

    python3 tools/render_sung.py                              # the default: say what there is to do, ask for nothing
    python3 tools/render_sung.py ROVERCUB GUARDIAN            # the same, of these
    python3 tools/render_sung.py --write ROVERCUB GUARDIAN    # have these sung
    python3 tools/render_sung.py --write --all                # have all that aren't (overnight: it may take hours)
    python3 tools/render_sung.py --index                      # only put app/data/sung.ts right, after files were deleted: no door needed

It asks the companion's singing door (daemons-companion's seer/singing; --door, http://127.0.0.1:4003 unless told) for one
daemon's verse at a time: the voice alone, which the app plays over the melody. The door needs a voice-design model loaded on
the Tiiny; this never loads one. Its key is read from $SINGING_KEY, else $LITELLM_KEY, and is never shown. Needs node 22.18 or
later, since the recipes for the voices are the companion's own TypeScript.

What it writes, each file whole or not at all:
  app/data/sung/<id>.m4a    a voice
  app/data/sung/made.json   what each was sung from, so that one whose song or recipe has changed is sung again, not used
  app/data/sung.ts          names those that can be used (React Native needs static requires)
  app/data/sung/later.json  those that couldn't be sung, to be tried last the next time (not in git)

Stop it whenever you like, and run it again: what is done isn't done twice.

Exit codes:  0 done, or said   1 some couldn't be sung   2 nothing can be: a wrong name, no key, no door, no voice, no node
             3 they would come to more than --most megabytes (80), so it stopped   130 interrupted
Python 3.9+, standard library only.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DOOR = "http://127.0.0.1:4003"
BYTES_A_SECOND = 11_600   # of song: measured on five parts the door had sung (96 kb/s AAC, a voice ending before its last rest)
IN_A_ROW = 3              # this many that fail together, and something is wrong
NO_VOICE = 2              # or this many for want of a voice: one alone may be words that the voice model won't say
TRIES = 5                 # at a door that doesn't answer
LARGEST = 5_000_000       # bytes: far more than a verse is
REQUEST_S = 60


class Stop(Exception):
    """No more can be done. Its words are shown."""


class Away(Stop):
    """The door didn't answer, this time."""


class NotSung(Exception):
    """This one couldn't be. Its words are shown."""


class NoVoice(NotSung):
    """This one couldn't be, and it may be that none can."""


# ---- what is to be sung ---------------------------------------------------------------------------------------------
def daemons(repo: Path) -> list:
    return json.loads((repo / "app/data/daemons.json").read_text(encoding="utf-8"))


def recipes(repo: Path, rows: list) -> dict:
    """{id: how its voice sounds}: the companion's, as the app has it"""
    vendor = repo / "app/vendor/companion/src"
    script = ("import { readFileSync } from 'node:fs';"
              "const { voiceRecipe } = await import(%s); const { sayable } = await import(%s);"
              "const rows = JSON.parse(readFileSync(0, 'utf8'));"
              "console.log(JSON.stringify(rows.map(({ id, types, category }) => [id, sayable(voiceRecipe({ types, category, species: id }))])));"
              % (json.dumps((vendor / "psyche/voices.ts").as_uri()), json.dumps((vendor / "machine/say.ts").as_uri())))
    asked = json.dumps([{k: r[k] for k in ("id", "types", "category")} for r in rows])
    try:
        ran = subprocess.run(["node", "--no-warnings", "--input-type=module", "-e", script], input=asked, capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        ran = None
    if ran is None or ran.returncode:
        raise Stop("the voices' recipes couldn't be read: that needs node 22.18 or later.")
    return dict(json.loads(ran.stdout))


def bodies(repo: Path, rows: list, told: dict) -> dict:
    """{id: what the door is sent}: the daemon's own verse"""
    songs = json.loads((repo / "app/vendor/companion/data/songs.json").read_text(encoding="utf-8"))
    out = {}
    for r in rows:
        part = songs["parts"][str(r["id"])]
        out[r["id"]] = {"recipe": told[r["id"]], "bpm": part["bpm"], "ring": songs["ring"], "notes": [n[:2] for n in part["notes"]], "sung": part["sung"]}
    return out


def seconds(body: dict) -> float:
    return sum(beats for _, beats in body["notes"]) * 60 / body["bpm"]


def digest(body: dict) -> str:
    return hashlib.sha256(json.dumps(body, sort_keys=True).encode("utf-8")).hexdigest()[:32]


# ---- what has been --------------------------------------------------------------------------------------------------
def put(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    try:
        part.write_bytes(data)
        os.replace(part, path)
    finally:
        if part.exists():
            part.unlink()


class Shelf:
    def __init__(self, repo: Path, want: dict):
        self.folder, self.index, self.want = repo / "app/data/sung", repo / "app/data/sung.ts", want
        try:
            self.made = json.loads((self.folder / "made.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.made = {}
        try:
            self.later = json.loads((self.folder / "later.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.later = []

    def put_off(self, i) -> None:
        if i not in self.later:
            self.later.append(i)
            put(self.folder / "later.json", json.dumps(self.later).encode())

    def file(self, i) -> Path:
        return self.folder / ("%d.m4a" % i)

    def has(self, i) -> bool:
        return self.made.get(str(i)) == digest(self.want[i]) and self.file(i).is_file()

    def bytes(self) -> int:
        return sum(p.stat().st_size for p in self.folder.glob("*.m4a")) if self.folder.is_dir() else 0

    def keep(self, i, sound: bytes) -> None:
        put(self.file(i), sound)
        self.made[str(i)] = digest(self.want[i])
        put(self.folder / "made.json", ("{\n" + ",\n".join('"%s":"%s"' % kv for kv in sorted(self.made.items(), key=lambda kv: int(kv[0]))) + "\n}\n").encode())
        self.name_them()
        if i in self.later:
            self.later.remove(i)
            put(self.folder / "later.json", json.dumps(self.later).encode())

    def tidy(self) -> None:
        for p in self.folder.glob("*.part") if self.folder.is_dir() else []:
            p.unlink()
        self.name_them()

    def name_them(self) -> None:
        inside = "".join('  %d: require("./sung/%d.m4a"),\n' % (i, i) for i in sorted(self.want) if self.has(i))
        text = ("// Generated by tools/render_sung.py -- never edit. React Native needs each file named by a static require.\n"
                "export const SUNG: Record<number, number> = {%s};\n" % ("\n" + inside if inside else "")).encode("utf-8")
        if not self.index.is_file() or self.index.read_bytes() != text:
            put(self.index, text)


# ---- the door -------------------------------------------------------------------------------------------------------
class Door:
    def __init__(self, url: str, key: str):
        u = urllib.parse.urlsplit(url)
        if u.scheme not in ("http", "https") or not u.hostname:
            raise Stop("--door has to be an address, such as %s." % DOOR)
        self.at, self.key = u, key

    def ask(self, method: str, path: str, body=None, keyed=True):
        """(status, what came back)"""
        c = (http.client.HTTPSConnection if self.at.scheme == "https" else http.client.HTTPConnection)(self.at.hostname, self.at.port, timeout=REQUEST_S)
        headers = {"content-type": "application/json"}
        if keyed:
            headers["authorization"] = "Bearer " + self.key
        try:
            c.request(method, path, body=None if body is None else json.dumps(body).encode("utf-8"), headers=headers)
            r = c.getresponse()
            data = r.read(LARGEST)
            if r.length:
                raise NotSung("only part of it came")
            if r.status == 401 and keyed:
                raise Stop("the singing door won't take that key.")
            return r.status, data
        except (OSError, http.client.HTTPException):
            raise Away("the singing door at %s doesn't answer." % self.at.netloc.rsplit("@", 1)[-1])
        finally:
            c.close()

    def told(self, *a, **k) -> dict:
        status, data = self.ask(*a, **k)
        try:
            out = json.loads(data)
        except ValueError:
            out = None
        if status not in (200, 202) or not isinstance(out, dict):
            raise NotSung("the door answered %d" % status)
        return out


def patient(ask, look_s: float):
    """What `ask` gives: again, less and less soon, if the door doesn't answer."""
    for n in range(1, TRIES + 1):
        try:
            return ask()
        except Away:
            if n == TRIES:
                raise
            time.sleep(look_s * 2 ** (n - 1))


def render(door: Door, body: dict, limit_s: float, queue_s: float, look_s: float) -> bytes:
    """One part, sung: in limit_s once it is begun, and queue_s before, since one given up may still be at the door."""
    try:
        job = str(door.told("POST", "/v1/sing/make", body).get("job"))
    except Away:   # it may have been heard, so it isn't asked again now
        patient(lambda: door.ask("GET", "/health", keyed=False), look_s)
        raise NotSung("the door didn't answer, but does now")
    if not re.fullmatch(r"[0-9a-f]{32}", job):
        raise NotSung("the door gave no job")
    asked, begun = time.monotonic(), None
    while True:
        time.sleep(look_s)
        now = patient(lambda: door.told("GET", "/v1/sing/job/" + job), look_s)
        if now.get("state") == "done":
            break
        if now.get("state") == "failed":
            why = str(now.get("error") or "it doesn't say why")[:200]
            # the door's own words when the model that speaks isn't there, or won't say this
            raise (NoVoice if why.startswith("the voice answered") or "refused" in why else NotSung)(why)
        if begun is None and now.get("state") != "queued":
            begun = time.monotonic()
        if begun is None and time.monotonic() > asked + queue_s:
            forget(door, job)
            raise NotSung("the door was busy too long")
        if begun is not None and time.monotonic() > begun + limit_s:
            raise NotSung("it took too long")
    status, sound = patient(lambda: door.ask("GET", "/v1/sing/file/%s.m4a" % job), look_s)
    if status != 200 or sound[4:8] != b"ftyp":
        raise NotSung("what came is not a sound")
    forget(door, job)
    return sound


def forget(door: Door, job: str) -> None:
    try:
        door.ask("DELETE", "/v1/sing/file/" + job)
    except (Stop, NotSung):
        pass   # the door clears up by itself in time


# ---- the command ----------------------------------------------------------------------------------------------------
def key_of(env) -> str:
    key = (env.get("SINGING_KEY") or env.get("LITELLM_KEY") or "").strip()
    if not key:
        raise Stop("put the singing door's key in $SINGING_KEY first.")
    if not re.fullmatch(r"[!-~]+", key):
        raise Stop("what is in $SINGING_KEY is not a key.")
    return key


def sing(a, shelf: Shelf, todo: list) -> int:
    shelf.tidy()
    door = Door(a.door, key_of(os.environ))
    if door.ask("GET", "/health", keyed=False)[0] != 200:
        raise Stop("what answers at that address is not the singing door.")
    todo = sorted(todo, key=lambda r: r["id"] in shelf.later)
    most = a.most * 1e6
    failed, row, mute = [], 0, 0
    for n, r in enumerate(todo, 1):
        over = "render_sung: stopped. The songs would come to more than %g MB, which is for the author to decide (--most)." % a.most
        if shelf.bytes() > most:
            print(over)
            return 3
        began = time.monotonic()
        try:
            sound = render(door, shelf.want[r["id"]], a.minutes * 60, a.queue * 60, a.look)
        except NotSung as e:
            print("%d of %d: %s couldn't be sung: %s" % (n, len(todo), r["name"], e), flush=True)
            failed.append(r["name"])
            shelf.put_off(r["id"])
            row += 1
            mute = mute + 1 if isinstance(e, NoVoice) else 0
            if mute >= NO_VOICE:
                raise Stop("the door has no voice to sing with (%s). Is a voice-design model loaded on the Tiiny?" % e)
            if row >= IN_A_ROW:
                print("render_sung: stopped. %d together couldn't be sung, so something is wrong." % row)
                return 1
            continue
        row = mute = 0
        old = shelf.file(r["id"]).stat().st_size if shelf.file(r["id"]).is_file() else 0
        if shelf.bytes() - old + len(sound) > most:
            print(over)
            return 3
        shelf.keep(r["id"], sound)
        print("%d of %d: %s, %d KB in %d s" % (n, len(todo), r["name"], len(sound) // 1000, time.monotonic() - began), flush=True)
    print("render_sung: %d sung; %.1f MB in all." % (len(todo) - len(failed), shelf.bytes() / 1e6))
    if failed:
        print("Not sung: %s. Run it again to try them again." % ", ".join(failed))
    return 1 if failed else 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Have the daemons' own songs sung, for the app to carry.")
    ap.add_argument("names", nargs="*", help="which daemons, by name")
    ap.add_argument("--write", action="store_true", help="have them sung (without it, only say what there is to do)")
    ap.add_argument("--index", action="store_true", help="only put app/data/sung.ts right")
    ap.add_argument("--all", action="store_true", help="with --write: every daemon")
    ap.add_argument("--door", default=DOOR, help="the singing door (%s)" % DOOR)
    ap.add_argument("--most", type=float, default=80, help="stop before the files come to more than this many megabytes (80)")
    ap.add_argument("--minutes", type=float, default=15, help="give one part up when it has been making this long (15)")
    ap.add_argument("--queue", type=float, default=30, help="or has waited this many minutes to be begun (30)")
    ap.add_argument("--look", type=float, default=3, help="seconds between looks at how a part is getting on (3)")
    ap.add_argument("--repo", default=str(REPO), help="this repository (default: where this tool is)")
    a = ap.parse_args(argv)
    repo = Path(a.repo)
    try:
        rows = daemons(repo)
        by_name = {r["name"].upper(): r for r in rows}
        unknown = [n for n in a.names if n.upper() not in by_name]
        if unknown:
            raise Stop("there is no daemon called %s." % ", ".join(unknown))
        if a.write and bool(a.names) == a.all:
            raise Stop("say which daemons, or --all.")
        asked = [by_name[n.upper()] for n in dict.fromkeys(n.upper() for n in a.names)] or rows
        shelf = Shelf(repo, bodies(repo, rows, recipes(repo, rows)))
        if a.index:
            shelf.tidy()
            print("render_sung: app/data/sung.ts names %d." % sum(shelf.has(r["id"]) for r in rows))
            return 0
        todo = [r for r in asked if not shelf.has(r["id"])]
        if a.write:
            return sing(a, shelf, todo)
    except Stop as e:
        print("render_sung: %s" % e)
        return 2
    except KeyboardInterrupt:
        print("\nrender_sung: interrupted. Run it again to go on from here.")
        return 130
    length = sum(seconds(shelf.want[r["id"]]) for r in todo)
    print("render_sung: %d of %d to be sung; nothing was asked for (--write does that)." % (len(todo), len(asked)))
    if todo:
        names = [r["name"] for r in todo]
        print("  %s%s" % (", ".join(names[:12]), " and %d more" % (len(names) - 12) if len(names) > 12 else ""))
        print("  %d s of song, about %.1f MB; %.1f MB is here already, and it stops at %g MB." % (length, length * BYTES_A_SECOND / 1e6, shelf.bytes() / 1e6, a.most))
    return 0


if __name__ == "__main__":
    sys.exit(main())
