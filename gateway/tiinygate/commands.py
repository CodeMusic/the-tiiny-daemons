r"""Commands: WHEN a message fits some words, DO an action on this computer. They are made only on the page (page.py).

How a message fits. The app does this too, in TypeScript; shared/command_cases.json is the test of both, so the rules are
kept simple enough to write twice. Characters are Unicode's; L, N, M, P, Z, S are its general categories.

1. An apostrophe is any of  ' U+2018 U+2019 U+02BC U+FF07. Read each as a plain ' first (one for one: places don't move).
2. A WORD starts with a letter or number (L, N) and goes on through letters, numbers and marks (L, N, M); an apostrophe
   with a letter or number straight after it is inside the word. Anything else (spaces, punctuation, hyphens, emoji) only
   comes between words. In JavaScript: /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:'[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu
3. Two words are the same if they are equal once made lower case, then NFC. So é is é however it was typed; é is not e.
4. A rule's words, in order and with none between, must be the message's first words (starts), last words (ends), all of
   its words (is), or found anywhere, the first place counting (contains). A rule with no words in it never fits.
5. "any": the first rule in the list that fits is the one taken off. "all": every rule must fit, and the first in the list
   is taken off. No rules never fits.
6. The REST is the message as typed, without the stretch from the taken-off rule's first word to its last:
   - BEFORE is what stood ahead of it, less any run of  SPACE , ; : - – — " ' “ ” ‘ ’ « » ( [ ¿ ¡  at its end.
   - AFTER is what followed, less any run of  , . ; : ! ? … - – — " ' “ ” ‘ ’ « » ) ]  at its start, then SPACE; and then,
     if a run of - – — comes next with SPACE or nothing after it, less that and the SPACE.
   - Either one holding nothing but P, Z and control or format characters (Cc, Cf) is dropped.
   - Trim SPACE from the ends of both and join what is left with one space. SPACE is: space, tab, LF, CR, U+00A0.
"""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import asdict, dataclass, field, replace
from typing import Callable, Dict, Iterable, List, Optional, Tuple

from . import fsutil

TESTS = ("starts", "contains", "ends", "is")
MATCHES = ("any", "all")
WHO = ("owner", "everyone")
MAX_COMMANDS, MAX_RULES, MAX_WORDS, MAX_NAME, MAX_FIELD = 200, 20, 200, 60, 2000
MAX_TEXT, MAX_DAEMON = 4000, 40  # what a phone sends
_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")


@dataclass(frozen=True)
class Rule:
    test: str
    words: str


@dataclass(frozen=True)
class Command:
    id: str
    name: str
    rules: List[Rule]
    action: str
    match: str = "any"
    on: bool = True
    fields: Dict[str, str] = field(default_factory=dict)
    confirm: bool = True  # the phone asks first
    who: str = "owner"


# ---- fitting ----
_APOSTROPHES = dict.fromkeys(map(ord, "\u2018\u2019\u02bc\uff07"), "'")
_SPACE = " \t\n\r\u00a0"
_DASHES = "-\u2013\u2014"
_QUOTES = "\"'\u201c\u201d\u2018\u2019\u00ab\u00bb"
_BEFORE = _SPACE + ",;:" + _DASHES + _QUOTES + "([\u00bf\u00a1"
_AFTER = ",.;:!?\u2026" + _DASHES + _QUOTES + ")]"


def _begins(c: str) -> bool:
    return unicodedata.category(c)[0] in "LN"


def _goes_on(c: str) -> bool:
    return unicodedata.category(c)[0] in "LNM"


def words_of(text: str) -> List[Tuple[str, int, int]]:
    """Each word as it is compared, and where it starts and ends in the text."""
    flat, n, out, i = text.translate(_APOSTROPHES), len(text), [], 0
    while i < n:
        if not _begins(flat[i]):
            i += 1
            continue
        j = i + 1
        while j < n and (_goes_on(flat[j]) or (flat[j] == "'" and j + 1 < n and _begins(flat[j + 1]))):
            j += 1
        out.append((unicodedata.normalize("NFC", flat[i:j].lower()), i, j))
        i = j
    return out


def _found(rule: Rule, said: List[Tuple[str, int, int]]) -> Optional[Tuple[int, int]]:
    """Where in the text a rule's words are, if it fits."""
    want = [w for w, _, _ in words_of(rule.words)]
    have = [w for w, _, _ in said]
    n, spare = len(want), len(have) - len(want)
    if not want or spare < 0:
        return None
    places = {"starts": [0], "ends": [spare], "is": [0] if spare == 0 else [], "contains": range(spare + 1)}[rule.test]
    at = next((i for i in places if have[i:i + n] == want), None)
    return None if at is None else (said[at][1], said[at + n - 1][2])


def _something(text: str) -> str:
    """The text, or nothing if it is only punctuation and space."""
    return text if any(unicodedata.category(c)[0] not in "PZ" and unicodedata.category(c) not in ("Cc", "Cf") for c in text) else ""


def _without(text: str, start: int, end: int) -> str:
    before, after = text[:start].rstrip(_BEFORE), text[end:].lstrip(_AFTER).lstrip(_SPACE)
    undashed = after.lstrip(_DASHES)
    if undashed != after and (not undashed or undashed[0] in _SPACE):
        after = undashed
    return " ".join(x for x in (_something(before).strip(_SPACE), _something(after).strip(_SPACE)) if x)


def fits(command: Command, text: str) -> Optional[str]:
    """The rest of the message, once the first rule that fits is taken off; None: no fit. (Whether it is on is not asked.)"""
    said = words_of(text)
    where = [_found(rule, said) for rule in command.rules]
    if command.match == "all" and None in where:
        return None
    place = next((w for w in where if w is not None), None)
    return None if place is None else _without(text, *place)


def first(commands: Iterable[Command], text: str) -> Optional[Tuple[Command, str]]:
    """The first that is on and fits, in the order given (a phone gives the owner's own, then its built-in ones)."""
    for c in commands:
        if c.on:
            rest = fits(c, text)
            if rest is not None:
                return c, rest
    return None


def may_use(command: Command, kind: str) -> bool:
    """Whether a phone of this kind ("owner" or "chat") may use it."""
    return command.who == "everyone" or kind == "owner"


# ---- what a phone sends ----
def clean_text(text: str) -> str:
    """A person's message without control characters or broken halves of characters; line ends and tabs stay."""
    return "".join(c for c in text if c in "\n\r\t" or unicodedata.category(c) not in ("Cc", "Cs"))


def clean_daemon(name: str) -> str:
    """The creature's name: one short line."""
    return "".join(c for c in name if unicodedata.category(c)[0] != "C").strip()[:MAX_DAEMON].strip()


# ---- keeping ----
def parse_rules(match, rules) -> List[Rule]:
    if match not in MATCHES:
        raise ValueError("When: choose any or all.")
    if not isinstance(rules, list) or len(rules) > MAX_RULES:
        raise ValueError("When: there can be %d lines at most." % MAX_RULES)
    out = []
    for r in rules:
        if not isinstance(r, dict) or r.get("test") not in TESTS or not isinstance(r.get("words"), str):
            raise ValueError("When: one of the lines is not filled in.")
        if len(r["words"]) > MAX_WORDS:
            raise ValueError("When: the words on one line are too long.")
        out.append(Rule(r["test"], r["words"]))
    return out


def parse(d) -> Command:
    """A command out of JSON, from the file or the page; ValueError with a sentence for a person."""
    if not isinstance(d, dict):
        raise ValueError("That is not a command.")
    ident, name, action, fields = d.get("id"), d.get("name"), d.get("action"), d.get("fields", {})
    if not isinstance(ident, str) or not _ID.fullmatch(ident):
        raise ValueError("That command's id is not one I can use.")
    if not isinstance(name, str) or not name.strip() or len(name) > MAX_NAME:
        raise ValueError("Give it a name, up to %d letters." % MAX_NAME)
    match = d.get("match", "any")
    rules = parse_rules(match, d.get("rules"))
    if not isinstance(action, str) or not action:
        raise ValueError("Choose what to Do.")
    if not isinstance(fields, dict) or not all(isinstance(v, str) and len(v) <= MAX_FIELD for v in fields.values()):
        raise ValueError("One of the boxes under Do is not text, or is too long.")
    on, confirm, who = d.get("on", True), d.get("confirm", True), d.get("who", "owner")
    if not isinstance(on, bool) or not isinstance(confirm, bool):
        raise ValueError("On and Ask first are yes or no.")
    if who not in WHO:
        raise ValueError("Who may use it: choose one.")
    return Command(ident, name.strip(), rules, action, match, on, dict(fields), confirm, who)


class Unreadable(Exception):
    """commands.json is there and can't be used. Nothing runs, and nothing is written over it."""


class Commands:
    """The owner's commands, in order, in a file that several processes may share (as phones.json is)."""

    def __init__(self, path: str):
        self.path = path
        self._lock = fsutil.FileLock(path)

    def _load(self) -> Tuple[List[Command], bool]:
        """The commands, and whether experiments are allowed."""
        try:
            text = fsutil.read_text(self.path)
            if text is None:
                return [], True
            data = json.loads(text)
            kept, experiments = data["commands"], data.get("experiments", True)
            if not isinstance(kept, list) or not isinstance(experiments, bool):
                raise ValueError
            found = [parse(d) for d in kept]
        except (OSError, ValueError, KeyError, TypeError, RecursionError):
            raise Unreadable(self.path) from None
        if len({c.id for c in found}) != len(found):
            raise Unreadable(self.path)
        return found, experiments

    def list(self) -> List[Command]:
        with self._lock.held():
            return self._load()[0]

    def experiments(self) -> bool:
        """Whether phones may use experiments, if they like."""
        with self._lock.held():
            return self._load()[1]

    def set_experiments(self, on: bool) -> None:
        self._change(lambda found: None, on)

    def find(self, ident: str) -> Optional[Command]:
        return next((c for c in self.list() if c.id == ident), None)

    def _change(self, do: Callable, experiments: Optional[bool] = None) -> None:
        with self._lock.held():
            found, allowed = self._load()  # raises before anything is written, if the file can't be read
            do(found)
            data = {"commands": [asdict(c) for c in found], "experiments": allowed if experiments is None else experiments}
            fsutil.write_private(self.path, json.dumps(data, indent=2) + "\n")

    @staticmethod
    def _at(found, ident: str) -> int:
        for i, c in enumerate(found):
            if c.id == ident:
                return i
        raise KeyError(ident)

    def save(self, command: Command, new: bool = True) -> None:
        def do(found):
            if not new:
                found[self._at(found, command.id)] = command
                return
            if len(found) >= MAX_COMMANDS:
                raise ValueError("There can be %d commands at most." % MAX_COMMANDS)
            found.append(command)
        self._change(do)

    def remove(self, ident: str) -> None:
        def do(found):
            del found[self._at(found, ident)]
        self._change(do)

    def set_on(self, ident: str, on: bool) -> None:
        def do(found):
            i = self._at(found, ident)
            found[i] = replace(found[i], on=on)
        self._change(do)

    def move(self, ident: str, by: int) -> None:
        """One place up (-1) or down (1); at the end of the list it stays where it is."""
        def do(found):
            i = self._at(found, ident)
            c = found.pop(i)
            found.insert(max(0, min(len(found), i + by)), c)
        self._change(do)
