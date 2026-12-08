"""The gateway's command line: setup, serve, settings, pair, phones, revoke, minds, start-at-login, demo.
Every failure a person can meet is one plain sentence (Fail); a key is typed unseen and never printed or taken as an argument."""
from __future__ import annotations

import argparse
import contextlib
import errno
import getpass
import json
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from typing import List, Optional
from urllib.parse import urlsplit

from . import actions, config, fsutil, login, minds, page, standin, upstream
from .commands import Commands
from .config import Config, Mind
from .jobs import Jobs
from .phones import CODE_LIFETIME, Phones
from .server import make


def cmd_of(platform: str) -> str:
    """How a person starts the gateway's program: Windows has the `py` launcher, where `python3` often does not exist."""
    return "py -m tiinygate" if platform == "win32" else "python3 -m tiinygate"


HOME_ENV = "TIINY_DAEMONS_HOME"
LOCAL_CLOUD = "http://127.0.0.1:4000"
LOCAL_CLOUD_NAME = "DAEMONS home"
LOCAL_CLOUD_MODEL = "seer-home"  # never seer-talk: that one can lead out of the house
ADDRESS_IN_USE = (errno.EADDRINUSE, 98, 48, 10048)


class Fail(Exception):
    """A problem to tell a person in one sentence; the text must never hold a key."""


class Context:
    """Everything the commands touch outside themselves, so a test can stand in for each."""

    def __init__(self, env=None):
        self.env = os.environ if env is None else env
        self.out = lambda text: print(text, flush=True)
        self.err = lambda text: print(text, file=sys.stderr, flush=True)
        self.ask = self._ask
        self.secret = self._secret
        self.run = lambda argv: subprocess.call(argv)
        self.local_cloud = self.env.get("TIINY_DAEMONS_LOCAL_CLOUD") or LOCAL_CLOUD  # where to look for the DAEMONS local cloud
        self.platform = sys.platform
        self.python = sys.executable or "python3"
        self.page_port = page.PORT  # where `serve` puts the commands page
        self.open_page = webbrowser.open
        self.serving = None  # called with the running server, once it is listening
        self.log = None  # where the gateway's one line a request goes (None: standard error)

    @staticmethod
    def _ask(prompt: str, default: str = "") -> str:
        try:
            got = input("%s%s: " % (prompt, " [%s]" % default if default else ""))
        except EOFError:
            raise Fail("Nothing was typed, so I stopped. Run the command again in a terminal window.") from None
        return got.strip() or default

    @staticmethod
    def _secret(prompt: str) -> str:
        try:
            return getpass.getpass(prompt + " (nothing shows as you type): ")
        except EOFError:
            raise Fail("Nothing was typed, so I stopped. Run the command again in a terminal window.") from None


# ---- small helpers ----
def home_of(args, ctx: Context) -> str:
    chosen = args.home or ctx.env.get(HOME_ENV) or os.path.dirname(config.DEFAULT_PATH)
    return os.path.abspath(os.path.expanduser(chosen))


def clean_key(typed: str) -> str:
    """A typed or pasted key without the spaces and line ends that come along with it."""
    return "".join((typed or "").split())


def clean_url(typed: str, what: str) -> str:
    text = (typed or "").strip()
    if not text:
        raise Fail("%s was left empty. Type it like http://192.168.1.20 and try again." % what)
    if "://" not in text:
        text = "http://" + text
    try:
        parts = urlsplit(text)
        parts.port  # noqa: B018  (a bad port raises here)
    except ValueError:
        parts = None
    if parts is None or parts.scheme not in ("http", "https") or not parts.hostname:
        raise Fail("%s is not an address I can use. Type it like http://192.168.1.20 and try again." % what)
    return text.rstrip("/")


def yes(text: str) -> bool:
    return (text or "").strip().lower().startswith("y")


@contextlib.contextmanager
def readable(path: str, what: str, remedy: str):
    """Turn a file that is there but unusable into a sentence that says what to do about it."""
    try:
        yield
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise Fail("%s (%s) can't be read. %s" % (what, path, remedy)) from None


def settings_remedy(ctx: Context) -> str:
    return "Run `%s setup` again to make it fresh, or put back a copy." % cmd_of(ctx.platform)


def phones_remedy(path: str, ctx: Context) -> str:
    return "Delete %s, then make new codes with `%s pair`; phones will need pairing again." % (path, cmd_of(ctx.platform))


def misnamed(path: str, e: config.NameTaken) -> Fail:
    return Fail("In the settings file (%s), a mind can't be named %s. Open the file and give that mind another name." % (path, e))


def load_config(home: str, ctx: Context) -> Config:
    path = os.path.join(home, "config.json")
    if not os.path.exists(path):
        raise Fail("The gateway isn't set up yet. Run `%s setup` first." % cmd_of(ctx.platform))
    with readable(path, "The settings file", settings_remedy(ctx)):
        try:
            return config.load(path)
        except config.NameTaken as e:
            raise misnamed(path, e) from None


def save_config(home: str, cfg: Config) -> None:
    config.save(os.path.join(home, "config.json"), cfg)


def phones_of(home: str) -> Phones:
    return Phones(os.path.join(home, "phones.json"))


def check_tiiny(url: str, key: str):
    """Ask the Tiiny for its model list: ('ok', n) | ('key', 0) | ('away', 0) | ('odd', status)."""
    try:
        up = upstream.ask(url, key, "GET", "/api/v1/models/", timeout=8)
    except upstream.UpstreamError:
        return "away", 0
    try:
        if up.status in (401, 403):
            return "key", 0
        if up.status != 200:
            return "odd", up.status
        try:
            return "ok", len(json.loads(up.read_all(limit=4 * 1024 * 1024)).get("data", []))
        except (ValueError, AttributeError, upstream.UpstreamError):
            return "odd", up.status
    finally:
        up.close()


def say_tiiny_problem(kind: str, url: str, status: int) -> str:
    if kind == "away":
        return ("Nothing answered at %s. Check the address (TiinyOS shows it) and that this computer is on the same "
                "network as the Tiiny, then try again." % url)
    if kind == "key":
        return "The Tiiny did not accept that key. Copy it again from TiinyOS > Settings > API Key."
    return "Something answered at %s but it did not act like a Tiiny (code %s). Check the address." % (url, status)


def looks_like_litellm(url: str) -> bool:
    try:
        up = upstream.ask(url, "", "GET", "/health/liveliness", timeout=2)
    except upstream.UpstreamError:
        return False
    try:
        return up.status == 200 and b"alive" in up.read_all(limit=4096).lower()
    except (upstream.UpstreamError, ValueError):
        return False
    finally:
        up.close()


# ---- setup ----
def cmd_setup(args, ctx: Context) -> int:
    home = home_of(args, ctx)
    path = os.path.join(home, "config.json")
    old: Optional[Config] = None
    if os.path.exists(path):
        try:
            old = config.load(path)
        except config.NameTaken as e:  # a fresh file would lose the other minds
            raise misnamed(path, e) from None
        except (OSError, ValueError, KeyError, TypeError):
            ctx.out("The old settings file can't be read, so this will make a fresh one.")
    url = clean_url(ctx.ask("Your Tiiny's address (like http://192.168.1.20)", old.tiiny_url if old else ""), "That address")
    key = clean_key(ctx.secret("Your Tiiny's API key, from TiinyOS > Settings > API Key"))
    if not key:
        raise Fail("No key was typed. Copy it from TiinyOS > Settings > API Key and try again.")
    kind, extra = check_tiiny(url, key)
    if kind != "ok":
        raise Fail(say_tiiny_problem(kind, url, extra))
    ctx.out("The Tiiny answered, with %d model%s ready." % (extra, "" if extra == 1 else "s"))
    cfg = Config(tiiny_url=url, tiiny_key=key, port=args.port or (old.port if old else config.DEFAULT_PORT),
                 minds=list(old.minds) if old else [])
    offer_local_cloud(cfg, ctx)
    save_config(home, cfg)
    ctx.out("Saved in %s (only you can read it)." % home)
    ctx.out("Next: `%s serve` to start the gateway, then `%s pair` for a code to type into the app." % (cmd_of(ctx.platform), cmd_of(ctx.platform)))
    ctx.out("Other minds the gateway can fall back to: `%s minds add`." % cmd_of(ctx.platform))
    return 0


def offer_local_cloud(cfg: Config, ctx: Context) -> None:
    url = ctx.local_cloud
    if any(m.url.rstrip("/") == url.rstrip("/") for m in cfg.minds) or not looks_like_litellm(url):
        return
    answer = ctx.ask("The DAEMONS local cloud is answering on this computer (%s). Add it as a mind, so chat can fall "
                     "back to it when the Tiiny is busy or away? It stays in the house. (y or n)" % url, "n")
    if not yes(answer):
        return
    key = clean_key(ctx.secret("The local cloud's key"))
    mind = Mind(LOCAL_CLOUD_NAME, url, key, think=LOCAL_CLOUD_MODEL, quick=LOCAL_CLOUD_MODEL)
    if minds.quick_check(mind, timeout=5):
        cfg.minds.append(mind)
        ctx.out("Added the local cloud as \"%s\"." % LOCAL_CLOUD_NAME)
    else:
        ctx.out("The local cloud did not accept that key, so it was not added. You can try again with `%s minds add`." % cmd_of(ctx.platform))


# ---- serve and demo ----
@contextlib.contextmanager
def commands_page(store: Commands, registry, home: str, port: int, ctx: Context):
    """The commands page, while the gateway runs. If it can't start, the gateway does without it."""
    told = os.path.join(home, "page.json")
    try:
        srv = page.make(store, registry, port, ctx.log)
    except (OSError, OverflowError):
        ctx.out("The commands page could not start, because port %d is taken; everything else works (to put the page "
                "elsewhere, add --page-port and another number)." % port)
        yield
        return
    threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.2}, daemon=True).start()
    try:
        try:
            srv.announce(told)
            ctx.out("To make commands, run `%s settings` in another window." % cmd_of(ctx.platform))
        except OSError:
            ctx.out("The commands page can't be opened, because I could not write %s; everything else works." % told)
        yield
    finally:
        srv.withdraw(told)
        srv.shutdown()
        srv.server_close()


@contextlib.contextmanager
def stopped_kindly():
    """SIGTERM (how a start-at-login service is stopped) becomes Ctrl+C, so everything is put away; a second changes nothing."""
    if threading.current_thread() is not threading.main_thread():  # only the main thread may say
        yield
        return
    told = []

    def stop(*_):
        if not told:
            told.append(True)
            raise KeyboardInterrupt

    before = signal.signal(signal.SIGTERM, stop)
    try:
        yield
    finally:
        if not told:  # once told, it stays put: what runs at exit (ending scripts) is not to be cut short
            signal.signal(signal.SIGTERM, before)


def run_gateway(cfg: Config, phones: Phones, jobs: Jobs, ctx: Context, lines: List[str], home: Optional[str] = None,
                page_port: int = page.PORT) -> int:
    """Serve until stopped. With a home, the owner's commands too, and the page they are made on."""
    store = Commands(os.path.join(home, "commands.json")) if home else None
    registry = actions.load(home) if home else None
    try:
        gate = make(cfg, phones, log=ctx.log, jobs=jobs, commands=store, actions=registry)
    except OSError as e:
        if e.errno in ADDRESS_IN_USE:
            raise Fail("Port %d is already in use, probably by another copy of the gateway. Stop that one, or use a "
                       "different port with --port." % cfg.port) from None
        raise Fail("I could not listen on port %d (%s). Try a different port with --port." % (cfg.port, type(e).__name__)) from None
    port = gate.server_address[1]
    try:
        ctx.out("Gateway listening on http://127.0.0.1:%d (this computer only). Press Ctrl+C to stop." % port)
        for line in lines:
            ctx.out(line)
        with stopped_kindly(), commands_page(store, registry, home, page_port, ctx) if home else contextlib.nullcontext():
            if ctx.serving:
                ctx.serving(gate)
            try:
                gate.serve_forever(poll_interval=0.2)
            except KeyboardInterrupt:
                pass
    finally:
        gate.server_close()
        left = jobs.unfinished()
        jobs.close()
    if left:
        ctx.out("%s still being made for a phone. I no longer follow %s, and the phone will say so when it next looks."
                % (("One thing was", "it") if left == 1 else ("%d things were" % left, "them")))
    ctx.out("Stopped.")
    return 0


def cmd_serve(args, ctx: Context) -> int:
    home = home_of(args, ctx)
    cfg = load_config(home, ctx)
    if args.port is not None:
        cfg.port = args.port
    phones = phones_of(home)
    with readable(phones.path, "The phones file", phones_remedy(phones.path, ctx)):
        count = len(phones.list())
    lines = ["%d phone%s paired." % (count, "" if count == 1 else "s")]
    kind, extra = check_tiiny(cfg.tiiny_url, cfg.tiiny_key)
    if kind == "ok":
        lines.append("The Tiiny answered.")
    else:
        lines.append("Heads up: the Tiiny did not answer just now. %s" % say_tiiny_problem(kind, cfg.tiiny_url, extra))
        lines.append("The gateway starts anyway and tries the Tiiny again for each message.")
    for folder in ("scripts", "skills"):
        fsutil.ensure_dir(os.path.join(home, folder))
    return run_gateway(cfg, phones, Jobs(os.path.join(home, "jobs")), ctx, lines, home,
                       ctx.page_port if args.page_port is None else args.page_port)


def cmd_settings(args, ctx: Context) -> int:
    link = page.find(os.path.join(home_of(args, ctx), "page.json"))
    if link is None:
        raise Fail("The commands page isn't running. Start the gateway with `%s serve`, leave that window open, then run "
                   "this again." % cmd_of(ctx.platform))
    try:
        opened = ctx.open_page(link)
    except (OSError, webbrowser.Error):
        opened = False
    if opened:
        ctx.out("Opening the commands page in your browser.")
    else:
        ctx.out("No browser opened. Paste this into one on this computer, and show it to nobody:")
        ctx.out("    " + link)
    return 0


def cmd_demo(args, ctx: Context) -> int:
    stand = standin.start(shelf=standin.Shelf())
    try:
        with tempfile.TemporaryDirectory(prefix="tiiny-demo-") as folder:
            cfg = Config(tiiny_url=stand.url, tiiny_key=standin.KEY, port=args.port)
            phones = Phones(os.path.join(folder, "phones.json"))
            code = phones.code("owner")
            lines = ["DEMO: a pretend Tiiny answers, with made-up models and short canned replies. Nothing here is real,",
                     "and nothing is kept: the phone you pair is forgotten when you press Ctrl+C.",
                     "Pairing code: %s (good for %d minutes, one phone)" % (show_code(code), CODE_LIFETIME // 60),
                     "Or, to see a chat only phone: %s" % show_code(phones.code("chat")),
                     "Point your https tunnel at this port, as the guide says, then type the code into the app."]
            return run_gateway(cfg, phones, Jobs(os.path.join(folder, "jobs")), ctx, lines)
    finally:
        stand.stop()


# ---- pairing ----
def show_code(code: str) -> str:
    return code[:4] + "-" + code[4:]


def cmd_pair(args, ctx: Context) -> int:
    phones = phones_of(home_of(args, ctx))
    kind = "chat" if args.chat_only else "owner"
    with readable(phones.path, "The phones file", phones_remedy(phones.path, ctx)):
        code = phones.code(kind)
    ctx.out("Pairing code: %s" % show_code(code))
    ctx.out("Good for %d minutes and one phone. It makes %s." % (
        CODE_LIFETIME // 60, "a chat only phone (no downloading, loading or deleting)" if kind == "chat" else "an owner phone"))
    ctx.out("Type it into the app while the gateway is running.")
    return 0


def cmd_phones(args, ctx: Context) -> int:
    phones = phones_of(home_of(args, ctx))
    with readable(phones.path, "The phones file", phones_remedy(phones.path, ctx)):
        found = phones.list()
    if not found:
        ctx.out("No phones are paired yet. Make a code with `%s pair`." % cmd_of(ctx.platform))
        return 0
    for p in found:
        ctx.out("%s  (%s, paired %s)" % (p.name, "owner" if p.kind == "owner" else "chat only",
                                         time.strftime("%Y-%m-%d", time.localtime(p.paired_at))))
    ctx.out("To remove one: `%s revoke NAME`." % cmd_of(ctx.platform))
    return 0


def cmd_revoke(args, ctx: Context) -> int:
    name = " ".join(args.name)
    phones = phones_of(home_of(args, ctx))
    with readable(phones.path, "The phones file", phones_remedy(phones.path, ctx)):
        gone = phones.revoke(name)
    if not gone:
        raise Fail("No phone named %s. `%s phones` lists them." % (name, cmd_of(ctx.platform)))
    ctx.out("%s can no longer use the gateway." % name)
    return 0


# ---- minds ----
def find_mind(cfg: Config, name: str) -> Optional[Mind]:
    return next((m for m in cfg.minds if m.name.casefold() == name.strip().casefold()), None)


def cmd_minds(args, ctx: Context) -> int:
    home = home_of(args, ctx)
    cfg = load_config(home, ctx)
    action = getattr(args, "action", None) or "list"
    if action == "list":
        if not cfg.minds:
            ctx.out("No other minds are set up. The Tiiny answers alone. Add one with `%s minds add`." % cmd_of(ctx.platform))
        for m in cfg.minds:
            models = ", ".join("%s=%s" % (k, getattr(m, k)) for k in ("think", "quick", "speak") if getattr(m, k))
            ctx.out("%s  %s  %s  %s%s" % (m.name, m.kind, m.url, "leaves home" if m.leaves_home else "stays home",
                                          "  " + models if models else ""))
        return 0
    if action == "add":
        return add_mind(args, ctx, home, cfg)
    if action == "test":
        name = " ".join(args.name)  # a name with spaces works quoted or not, as `revoke` does
        chosen = [find_mind(cfg, name)] if name else list(cfg.minds)
        if None in chosen:
            raise Fail("No mind named %s. `%s minds` lists them." % (name, cmd_of(ctx.platform)))
        if not chosen:
            ctx.out("No other minds are set up, so there is nothing to test.")
        bad = 0
        for m in chosen:
            ok = minds.quick_check(m, timeout=5)
            bad += not ok
            ctx.out("%s %s." % (m.name, "answered" if ok else "did not answer (check its address and key)"))
        return 1 if bad else 0
    if action == "remove":
        name = " ".join(args.name)
        m = find_mind(cfg, name)
        if m is None:
            raise Fail("No mind named %s. `%s minds` lists them." % (name, cmd_of(ctx.platform)))
        cfg.minds.remove(m)
        save_config(home, cfg)
        ctx.out("Removed %s." % m.name)
        return 0
    raise Fail("Unknown minds action.")


def add_mind(args, ctx: Context, home: str, cfg: Config) -> int:
    name = (args.name if args.name is not None else ctx.ask("Name for this mind (phones see it when it answers)")).strip()
    if not name:
        raise Fail("A mind needs a name.")
    if config.reserved(name):
        raise Fail("A mind can't be named tiiny or phone: those names are the Tiiny's and the iPhone's own. Pick another.")
    if find_mind(cfg, name):
        raise Fail("A mind named %s is already set up. Remove it first, or pick another name." % name)
    kind = args.kind or ctx.ask("Kind (openai, acestep or singing)", "openai").strip().lower()
    if kind not in config.MIND_KINDS:
        raise Fail("The kind must be one of: %s." % ", ".join(config.MIND_KINDS))
    url = clean_url(args.url if args.url is not None else ctx.ask("Where it is (its address, like http://127.0.0.1:4000)"), "That address")
    models = {"think": "", "quick": "", "speak": ""}
    if kind == "openai":
        for field, label, given in (("think", "Model for thinking", args.think), ("quick", "Model for quick replies", args.quick),
                                    ("speak", "Model for speaking", args.speak)):
            models[field] = (given if given is not None else ctx.ask(label + " (blank for none)")).strip()
        if not any(models.values()):
            raise Fail("An openai mind needs at least one model to use: give --think, --quick or --speak, or answer the model questions.")
    if args.leaves_home or args.stays_home:
        leaves = bool(args.leaves_home)
    else:
        leaves = yes(ctx.ask("Does this mind leave home (for example, reach a service on the internet)? A phone must "
                             "turn such minds on itself. (y or n)", "n"))
    key = clean_key(ctx.secret("Its key (leave empty if it needs none)"))
    mind = Mind(name, url, key, kind=kind, leaves_home=leaves, **models)
    cfg.minds.append(mind)
    save_config(home, cfg)
    if minds.quick_check(mind, timeout=5):
        ctx.out("Added %s, and it answered." % name)
    else:
        ctx.out("Added %s, but it did not answer just now. Check its address and key; `%s minds test \"%s\"` tries again." % (name, cmd_of(ctx.platform), name))
    return 0


# ---- start at login ----
def cmd_login(args, ctx: Context) -> int:
    home = home_of(args, ctx)
    folder = os.path.abspath(args.folder) if args.folder else login.default_folder(ctx.platform, home)
    workdir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    uid = os.getuid() if hasattr(os, "getuid") else 0
    try:
        service = login.plan(ctx.platform, folder, ctx.python, home, workdir, uid)
    except ValueError:
        raise Fail("I don't know how to start things at login on %s. Run `%s serve` yourself when you want it." % (ctx.platform, cmd_of(ctx.platform))) from None
    try:
        os.makedirs(folder, exist_ok=True)
        with open(service.path, "wb") as f:
            f.write(service.data)
    except OSError:
        raise Fail("I could not write %s. Check that you may write in that folder." % service.path) from None
    ctx.out("Wrote %s. It holds no key; it only says to run the gateway when you log in." % service.path)
    ctx.out("To turn it on, run this one command:")
    ctx.out("    " + login.shown(service.command, ctx.platform))
    if yes(ctx.ask("Turn it on now? (y or n)", "n")):
        code = ctx.run(service.command)
        if code != 0:
            raise Fail("That command did not work (it stopped with code %s). Run it yourself to see why." % code)
        ctx.out("Turned on.")
    ctx.out("To undo it later: %s." % ", then ".join(service.undo))
    return 0


# ---- the parser ----
def build_parser(platform: str = sys.platform) -> argparse.ArgumentParser:
    top = argparse.ArgumentParser(
        prog=cmd_of(platform), allow_abbrev=False,
        description="The Tiiny Daemons gateway (unofficial). Add --home FOLDER to any command to keep its files somewhere "
                    "other than ~/.tiiny-daemons (or set %s)." % HOME_ENV)
    sub = top.add_subparsers(dest="command")
    sub.add_parser("setup", help="tell it where your Tiiny is and its key").add_argument("--port", type=int)
    serve = sub.add_parser("serve", help="run the gateway")
    serve.add_argument("--port", type=int)
    serve.add_argument("--page-port", type=int, help="the port for the commands page (%d unless you say)" % page.PORT)
    sub.add_parser("settings", help="open the page where you make commands, in your browser")
    pair = sub.add_parser("pair", help="print a one-time code for a phone")
    pair.add_argument("--chat-only", action="store_true", help="the code makes a chat only phone")
    sub.add_parser("phones", help="list paired phones")
    sub.add_parser("revoke", help="remove a phone").add_argument("name", nargs="+")
    m = sub.add_parser("minds", help="the other minds the gateway can fall back to")
    ms = m.add_subparsers(dest="action")
    ms.add_parser("list", help="show them (the default)")
    add = ms.add_parser("add", help="add one (its key is asked for, unseen)")
    add.add_argument("--name")
    add.add_argument("--kind")
    add.add_argument("--url")
    add.add_argument("--think")
    add.add_argument("--quick")
    add.add_argument("--speak")
    add.add_argument("--leaves-home", action="store_true")
    add.add_argument("--stays-home", action="store_true")
    ms.add_parser("test", help="ask one (or all) whether it answers").add_argument("name", nargs="*")
    ms.add_parser("remove", help="forget one").add_argument("name", nargs="+")
    sub.add_parser("start-at-login", help="start the gateway when you log in").add_argument("--folder", help=argparse.SUPPRESS)
    sub.add_parser("demo", help="try the app with a pretend Tiiny").add_argument("--port", type=int, default=config.DEFAULT_PORT)
    return top


def main(argv: Optional[List[str]] = None, ctx: Optional[Context] = None) -> int:
    ctx = ctx or Context()
    argv = list(sys.argv[1:] if argv is None else argv)
    pre = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    pre.add_argument("--home")
    known, rest = pre.parse_known_args(argv)
    parser = build_parser(ctx.platform)
    args = parser.parse_args(rest)
    args.home = known.home
    if not args.command:
        ctx.out(parser.format_help())
        return 0
    handlers = {"setup": cmd_setup, "serve": cmd_serve, "settings": cmd_settings, "pair": cmd_pair, "phones": cmd_phones, "revoke": cmd_revoke,
                "minds": cmd_minds, "start-at-login": cmd_login, "demo": cmd_demo}
    try:
        return handlers[args.command](args, ctx)
    except Fail as e:
        ctx.err(str(e))
        return 1
    except KeyboardInterrupt:
        ctx.err("Stopped.")
        return 1
    except Exception as e:  # never a traceback, and never the text of an exception (it could hold a key)
        ctx.err("Something unexpected went wrong (%s). Try the command again; if it keeps happening, tell whoever "
                "gave you the gateway which command it was." % type(e).__name__)
        return 1
