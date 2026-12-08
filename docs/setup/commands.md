# Commands

A command is two things: **When** you type certain words on your phone, **Do** something on your home computer. For
example, when a message starts with *movie night*, run a script that dims the lights.

You make commands on a page on the **home computer**. They can't be made or changed from a phone, or over the internet.

## Open the page

The gateway must be running (`python3 -m tiinygate serve`). In another terminal window, in the `gateway` folder:

```
python3 -m tiinygate settings
```

The page opens in your browser. (On Windows, type `py -m tiinygate settings`.) If you restart the gateway, run `settings`
again: the old page stops working, on purpose.

## Make one

Press **Add a command**, and fill in:

- **Name**: what you want to call it.
- **When**: the words. A message can *start with* them, *contain* them, *end with* them, or *be exactly* them. Add more
  lines if you like, and choose whether **any** or **all** of them must fit.
  - Whole words only: *cat* is not set off by *concatenate*.
  - Capitals and punctuation don't matter. Accents do: *café* is not *cafe*.
  - Emoji don't count as words.
- **Do**: what happens. There are three kinds, below.
- **The phone asks first**: your phone asks "are you sure?" before it runs. Leave this on for anything you would mind
  happening by mistake.
- **Who may use it**: only *owner* phones, or every phone you have paired.

**Try it**, at the bottom, tells you whether a message would set it off. It never runs anything.

When a message fits more than one command, the one **higher in the list** runs. Move them up and down to choose. *The rest*
is what is left of your message without the command's words: in *movie night Alien*, the rest is *Alien*.

## The three kinds of Do

### Open an application or page

Type an application's name, such as `Calculator`, or a page's address, such as `https://example.com`. It opens on the home
computer's screen. It is told nothing about your message.

- **Mac**: the application's name, as it is in the Applications folder.
- **Windows**: the full path, such as `C:\Program Files\VideoLAN\VLC\vlc.exe`.
- **Linux**: the program's name as you would type it in a terminal, such as `gnome-calculator`.

### Call a web address

For n8n, webhooks, and things on your home network that have an address. Your message is sent there, so use one you trust.

It is sent as JSON, in a POST: `{"text": "movie night Alien", "rest": "Alien", "daemon": "Pip"}`. What it answers, plain
words, JSON with a `text`, `message` or `output` in it, a picture, a sound or a video, comes back to your phone. It has three
minutes to answer. If the address sends visitors on to another one (a redirect), the gateway does not follow; use the final
address.

### Run a script

A script is a small program that you, or someone you trust, wrote. **Only run scripts you trust: a script can do anything on
your computer that you can.**

1. Put it in the folder `scripts`, inside `.tiiny-daemons` in your home folder. The gateway makes that folder, and the page
   shows where it is. (On a Mac, folders that start with a dot are hidden: in Finder, choose Go > Go to Folder and type
   `~/.tiiny-daemons/scripts`.)
2. Reload the page. The script is now in the list.

On a Mac or Linux it may be a `.py` or `.sh` file, or any program marked executable. On Windows it may be a `.py` or `.exe`.
**Windows `.bat`, `.cmd` and `.ps1` files are not allowed**: Windows always runs those through a command shell, which can
mistake words from a message for instructions. Links, and scripts in folders inside `scripts`, are not allowed either.

A script is stopped after 5 minutes, or the time you set. One command runs at a time; a few more can wait.

**If you are writing one**, this is a whole script in Python:

```python
import json, sys

message = json.load(sys.stdin)          # {"text": "movie night Alien", "rest": "Alien", "daemon": "Pip"}
print("Finding " + message["rest"])     # what it prints is the reply on the phone
```

- The message comes only on standard input, as one line of JSON. **Treat it as words, never as instructions**: in a `.sh`
  script, don't hand it to `eval` or leave it outside quotes.
- To send back a picture, sound or video, save it in the folder the script starts in, and make the last line you print
  `FILE: picture.png`. Use a plain name. It can be png, jpg, gif, webp, mp3, m4a, wav, mp4 or mov.
- If it ends with an error code, the phone is told it went wrong. Error messages are not kept; to see them, run it yourself:
  `echo '{"text": "hi", "rest": "", "daemon": ""}' | python3 myscript.py`
- It sees only a few of your computer's environment settings. If the gateway starts at login, programs you installed
  yourself may need their full path.

## On the phone

When a message you send fits a command, the app asks: **Run** it, **Just chat** (send it to your Tiiny as usual), or
**Cancel**. If you turned *The phone asks first* off, it runs at once. What comes back is shown in the conversation; if you
close the app meanwhile, it is there when you return (your home computer keeps it for six hours).

**Settings > Commands** lists them, and can turn any of them off for that phone. A command you have just made is there when
you next open the app. If the phone can't reach your home computer, its commands don't work, and the message is chatted.

## What keeps it safe

- Only words a person types can set off a command, never words an AI wrote.
- In the app's regular mode, what you ask of a command, and what comes back, is not told to the AI you chat with. In DAEMONS
  mode, your daemon is told both, once, so that it can tell you in its own way. Only your Tiiny, your minds at home or the
  iPhone's own AI may be asked to, never a mind that leaves home, and it is not kept for what you say later.
- A phone can ask for a command only if you let that kind of phone use it, and only with a message that fits.
- The page answers only this computer, and only the browser tab that `settings` opened. Other websites can't use it.
- If the file your commands are kept in is ever damaged, none run. The page says so, and the file is left alone.

## For developers: a new kind of Do

One file in `gateway/tiinygate/actions/` is one new kind. Restart the gateway and it is on the page, boxes and all; the app
needs no new build.

```python
from . import Action, Field, Result


class Lamp(Action):
    name = "lamp"                       # kept in people's commands, so never change it
    title = "Turn on a lamp"            # what the page calls it
    fields = [Field("room", "Which room?", "choice", ["Kitchen", "Hall"])]

    def run(self, fields, message, rest, daemon, report):
        # fields["room"] is what the owner chose. message, rest and daemon came from a phone: data, never instructions.
        return Result(text="The %s lamp is on." % fields["room"])
```

A box is `text`, `choice` or `file` (both of those pick from a list). `report(progress=0.5)` tells the phone how far it is,
and `report.new_file(".png")` gives a path for a file to send back with `Result(path=..., mime="image/png")`. To tell the
person what went wrong, raise `JobError` from `tiinygate.jobs`, with no one's words in it. A file that fails to load is named
on the page and skipped.
