"""Starting the gateway at login: the file each platform wants, written to a folder, and the one command that turns it on.
Nothing here runs anything or writes outside the folder it is given; no file holds a key."""
from __future__ import annotations

import os
import plistlib
import re
import shlex
import subprocess
from dataclasses import dataclass
from typing import List
from xml.sax.saxutils import escape

LABEL = "com.tiiny-daemons.gateway"
UNIT = "tiiny-daemons.service"
TASK_FILE = "tiiny-daemons-task.xml"
TASK_NAME = "Tiiny Daemons gateway"


@dataclass
class Service:
    path: str
    data: bytes
    command: List[str]  # the one command that turns it on
    undo: List[str]  # plain-words steps that take it away again


def default_folder(platform: str, home: str) -> str:
    if platform == "darwin":
        return os.path.join(os.path.expanduser("~"), "Library", "LaunchAgents")
    if platform.startswith("linux"):
        return os.path.join(os.path.expanduser("~"), ".config", "systemd", "user")
    return home


def shown(argv: List[str], platform: str) -> str:
    """A command as a person would type it."""
    return subprocess.list2cmdline(argv) if platform == "win32" else " ".join(shlex.quote(a) for a in argv)


def _unit_word(s: str) -> str:
    if re.fullmatch(r"[A-Za-z0-9_./:@=,+-]+", s):
        return s
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"').replace("%", "%%").replace("$", "$$") + '"'


def plan(platform: str, folder: str, python: str, home: str, workdir: str, uid: int = 0) -> Service:
    run = [python, "-m", "tiinygate", "serve", "--home", home]
    log = os.path.join(home, "gateway.log")
    if platform == "darwin":
        path = os.path.join(folder, LABEL + ".plist")
        data = plistlib.dumps({"Label": LABEL, "ProgramArguments": run, "WorkingDirectory": workdir,
                               "RunAtLoad": True, "KeepAlive": True, "StandardOutPath": log, "StandardErrorPath": log})
        domain = "gui/%d" % uid
        return Service(path, data, ["launchctl", "bootstrap", domain, path],
                       ["launchctl bootout %s %s" % (domain, shlex.quote(path)), "delete the file %s" % path])
    if platform.startswith("linux"):
        path = os.path.join(folder, UNIT)
        text = ("[Unit]\nDescription=The Tiiny Daemons gateway (unofficial)\nAfter=network-online.target\n\n"
                "[Service]\nWorkingDirectory=%s\nExecStart=%s\nRestart=on-failure\nRestartSec=10\n\n"
                "[Install]\nWantedBy=default.target\n") % (_unit_word(workdir), " ".join(_unit_word(a) for a in run))
        return Service(path, text.encode("utf-8"), ["systemctl", "--user", "enable", "--now", path],
                       ["systemctl --user disable --now %s" % UNIT, "delete the file %s" % path])
    if platform == "win32":
        path = os.path.join(folder, TASK_FILE)
        xml = ('<?xml version="1.0" encoding="UTF-16"?>\n'
               '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">\n'
               "  <RegistrationInfo><Description>The Tiiny Daemons gateway (unofficial)</Description></RegistrationInfo>\n"
               "  <Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers>\n"
               '  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType>'
               "<RunLevel>LeastPrivilege</RunLevel></Principal></Principals>\n"
               "  <Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>"
               "<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>"
               "<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>"
               "<ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Enabled>true</Enabled></Settings>\n"
               '  <Actions Context="Author"><Exec><Command>%s</Command><Arguments>%s</Arguments>'
               "<WorkingDirectory>%s</WorkingDirectory></Exec></Actions>\n</Task>\n") % (
                   escape(python), escape(subprocess.list2cmdline(run[1:])), escape(workdir))
        return Service(path, xml.encode("utf-16"), ["schtasks", "/Create", "/TN", TASK_NAME, "/XML", path, "/F"],
                       ['schtasks /Delete /TN "%s" /F' % TASK_NAME, "delete the file %s" % path])
    raise ValueError(platform)
