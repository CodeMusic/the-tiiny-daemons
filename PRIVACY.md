# Privacy

Tiiny Daemons is a free app and a small program, the gateway, that you run on your own computer. **Whoever made them gets
nothing from you**: there is no account, no server of ours, no analytics, no advertising and no crash reporting in either.

## What is on your iPhone

- **Your conversations**, a daemon's personality and moods, its voice, the songs and spoken clips kept to play again, anything
  your commands sent back, and your settings, including what you wrote in Profile and your profile picture.
- **The key** the gateway gave this phone. It is in the iPhone's keychain, for this iPhone only, and isn't in backups.

If you back up your iPhone, to iCloud or a computer, all of that can be in the backup, songs made for you and what commands
sent back included, but not the key, nor what was spoken aloud, which can be made again.

Deleting a conversation deletes it from the phone, with what was spoken and sung in it. Deleting the app deletes it all, except
that iOS may leave the key in the keychain; `revoke` on your home computer makes that key useless.

## What leaves your iPhone

Only to **your gateway**, at the address you typed, and from there:

| What | Goes to |
|---|---|
| What you say, the conversation so far, your default instructions, and the name and *About you* in your profile | The AI that answers: your Tiiny, or another you allowed in *If the Tiiny is away* |
| What is read aloud, and the words of a song | The AI that speaks or sings it: the same ones |
| In DAEMONS mode, the last thing you and the daemon said, again, to work out how it feels | Your Tiiny, or an AI you allowed |
| A message that sets off a command | Your home computer, and whatever you told that command to do |
| The name you gave this phone | The gateway, so that you can tell your phones apart |

**Your profile picture is never sent anywhere.**

**Minds that leave home** are AI services on the internet that you added to your gateway yourself. They are never asked
unless you turn them on in the app, which says first what they will be sent; and never for a phone paired as *chat only*. What they do with it is up to them.

**The iPhone's own AI and voice** work on the phone. Nothing is sent.

**What a command asked and brought back** isn't told to the AI in regular mode. In DAEMONS mode your daemon is told, once, so
that it can tell you; never by a mind that leaves home.

**On the way.** Between the phone and your home computer all of this is encrypted, and goes by Tailscale or the tunnel you chose, wherever you
are. Tailscale says that it can't read what passes, by Serve or by Funnel; Cloudflare, as it works, could read what passes through its
computers. See their own policies. From the gateway to your Tiiny, inside your home, it isn't encrypted if the address you gave in setup is
`http`.

## What the gateway keeps, on your computer

In the folder `.tiiny-daemons`, in your home folder, readable only by you:

- your Tiiny's address and key, and those of any other minds;
- each paired phone's name, kind and when it paired, and its key and pairing codes only as scrambled copies that can't be turned back;
- the commands you made, with your scripts and skills;
- songs, videos and what commands made, so that the phone can fetch them. While the gateway runs, each is deleted within about six
  hours of being finished. When you stop the gateway (with Ctrl+C, or by a Mac or Linux telling it to), they are all deleted. **If it ends without
  the chance** (a crash, a power cut, its window being closed, Windows ending it), **they stay in the `jobs` folder in there until the gateway next starts**,
  when it deletes them first. The same is so of a file still in use, or put there by a skill that goes on by itself. If you never
  start it again, delete that folder yourself.

While it runs it prints one line for each request, such as `POST chat 200 owner 0.82s via=tiiny`: never a key, and never
anything you said. If it starts at login, those lines are kept:
on a Mac in `gateway.log` in that folder, on Linux in the system's own log.

Your Tiiny, and any other AI you use, may keep records of its own.

## What the app asks iOS for

- **Local network**, if you give it an address at home.
- Nothing else. A profile picture is picked in iOS's own picker, which shows the app only the picture you pick. The app never
  uses the microphone, the camera, your location or your contacts.

## Changes, and questions

This file's [history](https://github.com/CodeMusic/the-tiiny-daemons/commits/main/PRIVACY.md) shows every change. Ask
[here](https://github.com/CodeMusic/the-tiiny-daemons/issues), and remember that anyone can read what is asked there.
