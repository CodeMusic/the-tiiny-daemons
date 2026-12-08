# Set up the Tiiny Daemons gateway

The Tiiny Daemons app is **unofficial**: it is not made by, or connected with, Tiiny AI.

The app on your iPhone cannot talk to your Tiiny directly from anywhere in the world. So a small program, the
**gateway**, runs on a computer at home. It stands between your phone and your Tiiny, lets in only phones you have
paired, and keeps your Tiiny's key to itself.

```
 iPhone  --https-->  a tunnel  -->  the gateway (your home computer)  -->  your Tiiny
```

This guide takes about half an hour. Each step says which computer to use: **home computer** (the one that stays on and
is on the same network as your Tiiny) or **iPhone**.

If you only want to look around first, skip to [Try it without a Tiiny](#try-it-without-a-tiiny).

## What you need

- A Tiiny Pocket, switched on and on your home network.
- A home computer (Mac, Windows or Linux) that can stay on. It needs **Python 3.9 or newer**. To check, open a terminal
  (on Windows, Command Prompt or PowerShell) and type `python3 --version`. On Windows the command may be `py` instead of
  `python3`; use whichever answers. If neither does, install Python from python.org first.
- Nothing else to install: the gateway uses only what Python comes with.
- An iPhone with iOS 16.4 or newer, and the app (not in the App Store; the [README](../../README.md#build-the-app-yourself) says how to build it).
- One way to give your home computer a public `https` address. Step 4 has two choices: no domain name needed, or your own.

Commands below are written `python3 -m tiinygate ...`. **On Windows, type `py -m tiinygate ...` instead** (the program's
own messages say the right one for your system). Type them in a terminal **in the `gateway` folder** of this project
(`cd` into it first).

## 1. Get the gateway (home computer)

Either use git:

```
git clone https://github.com/CodeMusic/the-tiiny-daemons.git
```

or download the ZIP (the green Code button on the project's GitHub page, then Download ZIP) and unpack it. A ZIP
unpacks to a folder called `the-tiiny-daemons-main`; a git clone makes `the-tiiny-daemons`.

Then open a terminal in the project's `gateway` folder. After a git clone:

```
cd the-tiiny-daemons/gateway
```

After the ZIP:

```
cd the-tiiny-daemons-main/gateway
```

## 2. Find your Tiiny's address and key

The address is the Tiiny's address on your home network, for example `http://192.168.1.20`. TiinyOS shows it.

**The key is in TiinyOS > Settings > API Key.** Keep that page open; the next step asks for it.

## 3. Set up (home computer)

```
python3 -m tiinygate setup
```

It asks for the address, then the key. The key is typed **unseen**: nothing appears as you paste or type it. That is
normal. Spaces and line breaks that come along with a paste are removed for you.

It then asks the Tiiny a simple question to check both. You will see one of:

- `The Tiiny answered, with 2 models ready.` and the settings are saved. Only you can read the file
  (in `.tiiny-daemons` in your home folder).
- `Nothing answered at ...`: the address is wrong, or this computer is not on the Tiiny's network.
- `The Tiiny did not accept that key.`: copy it again from TiinyOS > Settings > API Key.

Nothing is saved until the check passes. If the DAEMONS local cloud is running on this computer, setup also offers to
add it as a second mind (see [Other minds](#6-other-minds-optional)); answer `n` if you do not know what that is.

Then start the gateway:

```
python3 -m tiinygate serve
```

It says `Gateway listening on http://127.0.0.1:4710 (this computer only)`. Leave this window open. Press Ctrl+C to stop it.
Step 7 makes it start by itself when you log in.

## 4. Give it a public address (home computer)

The app reaches your gateway through an `https` address that anyone on the internet could, in principle, type. The
tunnel is what makes that address. Choose one:

- **No domain name: Tailscale Funnel.** Free to try, nothing to buy.
- **A domain of your own: Cloudflare Tunnel.**

The steps for each are in **[tunnels.md](tunnels.md)**. Come back here when you have an address like
`https://something.example`.

**Check that it really works.** On your iPhone (or any computer), open this in a browser, with your own address:

```
https://YOUR-ADDRESS/health
```

You should see `{"gateway": "tiiny-daemons", "version": 1}`. If you do, the road from the internet to your gateway is
open. If you do not, see [troubleshooting.md](troubleshooting.md).

## 5. Pair your iPhone

**Home computer**, in a second terminal window (the gateway keeps running in the first):

```
python3 -m tiinygate pair
```

It prints a code like `7EZU-K2XC`. It is good for **10 minutes and one phone**.

**iPhone**: open the app, type your public address and the code.

<img src="../pictures/connect.png" alt="The app's first screen, asking for an address and a pairing code" width="260">

The app trades the code for a key of its own, kept on that phone. The gateway keeps only a scrambled copy. To see who
is paired:

```
python3 -m tiinygate phones
```

**Two kinds of phone.** The default is an *owner* phone, which can do everything the app offers, including downloading,
loading and deleting models on the Tiiny. For a family member or a friend who should only chat, make a *chat only* code:

```
python3 -m tiinygate pair --chat-only
```

## 6. Other minds (optional)

If your Tiiny is busy or switched off, the gateway can ask other AI services you already run, in order. A phone is told
whenever an answer came from somewhere other than the Tiiny.

```
python3 -m tiinygate minds add
```

It asks for a name, where it is, which models to use, and its key (unseen). It asks one more thing: **does this mind leave
home?** The default is **no**. Say yes only for a service on the internet (so your words would leave the house); a phone
then uses it only if its owner turned that on.

Other commands:

```
python3 -m tiinygate minds            # list them (no keys shown)
python3 -m tiinygate minds test       # ask each whether it answers
python3 -m tiinygate minds remove NAME
```

A mind cannot be named `tiiny` or `phone`. The kinds are `openai` (any service that speaks the usual chat way), `acestep` (makes
whole songs) and `singing`.

## 7. Start at login (home computer)

```
python3 -m tiinygate start-at-login
```

It writes the file your system needs, says where, and prints **one command** that turns it on. Run that command. (It
also offers to run it for you; the default is no.) The file holds no key. What it writes, where, and the command, for each
system:

| System | File it writes | The command that turns it on |
|---|---|---|
| Mac (launchd) | `~/Library/LaunchAgents/com.tiiny-daemons.gateway.plist` | `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.tiiny-daemons.gateway.plist` |
| Linux (systemd, your user) | `~/.config/systemd/user/tiiny-daemons.service` | `systemctl --user enable --now ~/.config/systemd/user/tiiny-daemons.service` |
| Windows (Task Scheduler) | `tiiny-daemons-task.xml` in the `.tiiny-daemons` folder in your user folder | `schtasks /Create /TN "Tiiny Daemons gateway" /XML "%USERPROFILE%\.tiiny-daemons\tiiny-daemons-task.xml" /F` |

The tool prints the command with the real path filled in; copy that one.

The same goes for your tunnel: Tailscale and Cloudflare each have their own way to stay on after a restart, in
[tunnels.md](tunnels.md).

## 8. Commands (optional)

You can have your computer do something when you type certain words on your phone: run a script, open an application, call
a web address. You make these on a page on the home computer:

```
python3 -m tiinygate settings
```

**[commands.md](commands.md)** shows how.

## A lost or replaced phone

**Home computer:**

```
python3 -m tiinygate phones
python3 -m tiinygate revoke "Name Of Phone"
```

That phone's key stops working at once. Pair the new phone with a new code (step 5). A code nobody used stops working
after 10 minutes.

## Try it without a Tiiny

```
python3 -m tiinygate demo
```

This runs the gateway over a **pretend Tiiny** with made-up models and short canned replies, with its own temporary
settings, and prints a pairing code. Your real settings are not touched, and everything is forgotten when you press
Ctrl+C. Point your tunnel at the port it prints (step 4), then pair the app as in step 5.

## Undo everything

Do these in any order; each is independent.

1. **Stop the gateway**: Ctrl+C in its window.
2. **Stop it starting at login** (only if you did step 7). On a **Mac**:

   ```
   launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.tiiny-daemons.gateway.plist
   rm ~/Library/LaunchAgents/com.tiiny-daemons.gateway.plist
   ```

   On **Linux**:

   ```
   systemctl --user disable --now tiiny-daemons.service
   rm ~/.config/systemd/user/tiiny-daemons.service
   ```

   On **Windows** (Command Prompt):

   ```
   schtasks /Delete /TN "Tiiny Daemons gateway" /F
   ```

   (The file it wrote goes with the `.tiiny-daemons` folder in step 4.)
3. **Close the tunnel**: see the end of [tunnels.md](tunnels.md).
4. **Forget your settings and phones**: delete the folder `.tiiny-daemons` in your home folder. That removes the saved
   key and every pairing. (Delete the project folder too if you like.)
5. **On the iPhone**: delete the app.

If you want to be thorough, change the Tiiny's key in TiinyOS > Settings > API Key, if it offers that.

## What is and is not on the internet

Plainly, so you can decide:

- **A public address exists.** Anyone who learns it can reach your gateway's door. They can ask `/health` (it says only
  that a gateway is there) and try to pair.
- **Everything else needs a phone's key.** The gateway lets through a fixed list of things the app does (chat, speech,
  songs, listing models, and for owner phones, managing them). It **never** lets anyone shut down, restart or reset your
  Tiiny, change its Wi-Fi, reach its accounts or passwords, or anything not on the list.
- **Pairing needs a code from your screen.** Codes are 8 characters, last 10 minutes and work once. Ten wrong tries in ten
  minutes blocks pairing for ten minutes for everyone, so guessing does not get far.
- **Commands can only be made at the home computer.** If you make any, a phone can ask for them, and nothing more: it can
  not make or change one, or choose what a command runs. See [commands.md](commands.md).
- **Your Tiiny's key stays on the home computer.** Phones never see it. They hold keys of their own, which you can
  cancel one by one.
- **Your words are not kept by the gateway.** It writes one short line per request (what was asked for and how it
  went), never a key or any message text. Answers and songs pass through; finished songs, videos and what commands made are
  kept in the settings folder so the app can fetch them: for about six hours, or until you stop the gateway. After a crash, a
  power cut or a closed window, they stay until it next starts. [PRIVACY.md](../../PRIVACY.md) has the rest.
- **The tunnel's company carries your traffic.** With Cloudflare it passes through their servers. Read each company's own
  privacy page if that matters to you.
- **It is a small program written by one person and not checked by outside experts.** Run it on a computer you trust,
  keep Python up to date, and do not point a tunnel at anything but this gateway.
