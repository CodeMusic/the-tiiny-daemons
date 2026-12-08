"""Sing a song. The phone has the creature's notes and voice, so it does this one: it settles on the words with the person, sets
them to the melody, a syllable to a note, and asks for a song job (songs.py), which takes them to the singing door."""
from __future__ import annotations

from ..jobs import JobError, Result
from . import Action


class Sing(Action):
    name = "sing"
    title = "Have the daemon sing a song"
    does = "song"
    experimental = True

    def run(self, fields, message, rest, daemon, report) -> Result:
        raise JobError("update the app on this phone to use that command")
