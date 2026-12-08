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

![The commands page](../pictures/commands.png)

## Make one

Press **Add a command**, and fill in:

- **Name**: what you want to call it.
- **When**: the words. A message can *start with* them, *contain* them, *end with* them, or *be exactly* them. Add more
  lines if you like, and choose whether **any** or **all** of them must fit.
  - Whole words only: *cat* is not set off by *concatenate*.
  - Capitals and punctuation don't matter. Accents do: *café* is not *cafe*.
  - Emoji don't count as words.
- **Do**: what happens. There are three kinds, below, and three more that are [experiments](#experiments).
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

## Experiments

These are new, and may not always work. A phone can use them only with **Settings > Experiments** turned on in the app, which
it isn't at first. To keep them from every phone, untick *Let phones use experiments* at the bottom of the commands page.

### Have the daemon sing a song

In DAEMONS mode, your words start a song, just as *sing* and *make a song* already do. The rest of your message is what it is
of, or its words; with no more, you are asked. The app always asks first, and shows you
the song's words before it is made.

### Make a video on the Tiiny

The rest of your message is what the video is of: with *film* as the words, *film a cat in the snow*. A video model must already
be loaded on your Tiiny; this never loads one, and says so if there is none. It makes a few seconds, in a few minutes or more.

### Run a skill

A skill is for work that takes longer than a script should, up to an hour: making a music video, say. It is two small programs,
one that **starts** the work and one that **checks** on it. While it goes on, your other commands still work. **As with scripts,
only run ones you trust.** Find out, too, what a skill does when it is done: one made for something else may send a message,
post something, or use a service that costs money.

1. In the folder `skills`, inside `.tiiny-daemons` in your home folder, make a folder with the skill's name.
2. Put in it a program named `start` and one named `check`: `start.py` and `check.py`, for example. The same kinds of program
   are allowed as for scripts, and links aren't.
3. Reload the page, choose *Run a skill*, and choose yours.

**If you are writing one**, this is a whole skill for a Mac or Linux. It runs a program, here a made-up `make-film`. `start.py`:

```python
import json, subprocess, sys

message = json.load(sys.stdin)          # {"text": "film night Alien", "rest": "Alien", "daemon": "Pip"}
with open("log.txt", "w") as log:
    work = subprocess.Popen(["/full/path/to/make-film", "--about=" + message["rest"], "--out=film.mp4"],
                            stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
print(work.pid)                         # check.py is told this
```

`check.py`:

```python
import json, os, sys

started = json.load(sys.stdin)["started"]
try:
    os.kill(int(started), 0)            # is it still running? (this doesn't end it)
    print("GOING")
except ProcessLookupError:
    print("FILE: film.mp4" if os.path.exists("film.mp4") else "FAILED")
```

- Both start in the same folder, empty and made for that one run. What the skill makes must be saved there.
- `start` has a minute. It must set the work going in the background, and end.
- `check` is then run every few seconds, and has a minute each time. It gets what `start` got, and `started`: what `start`
  printed. The last line it prints is one of these:
  - `GOING`, or `GOING 40` if it is 40 per cent done;
  - `DONE`, or `FILE: film.mp4`, as for a script. Anything printed before it is the reply;
  - `FAILED`.
- Anything else, an error code, or a file that isn't there, is empty, is bigger than 128 MB or isn't of a kind listed above,
  ends it, and the phone is told. It is never started again by itself.
- After an hour, or when you stop the gateway, the gateway stops following it. **It doesn't end the work**: a skill left going
  in the background goes on, but the folder made for that run is deleted, with what is in it.

## On the phone

When a message you send fits a command, the app asks: **Run** it, **Just chat** (send it to your Tiiny as usual), or
**Cancel**. If you turned *The phone asks first* off, it runs at once. What comes back is shown in the conversation; if you
close the app meanwhile, it is there when you return (your home computer keeps it for about six hours, unless the gateway is stopped).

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

Two more lines are worth knowing: `queue = "lamp"` gives slow work a line of its own, so that other commands don't wait for it,
and `experimental = True` keeps it to phones with Experiments turned on.

A box is `text`, `choice` or `file` (both of those pick from a list). `report(progress=0.5)` tells the phone how far it is,
and `report.new_file(".png")` gives a path for a file to send back with `Result(path=..., mime="image/png")`. To tell the
person what went wrong, raise `JobError` from `tiinygate.jobs`, with no one's words in it. A file that fails to load is named
on the page and skipped.
