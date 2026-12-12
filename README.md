# The Tiiny Daemons

An iPhone app for the [Tiiny Pocket](https://tiiny.ai), and the small gateway at home that lets it reach yours safely.
**Unofficial**: not made by, or connected with, Tiiny AI.

| Regular mode | DAEMONS mode | Your Tiiny |
|---|---|---|
| ![A chat with the Tiiny](docs/pictures/chat.png) | ![A chat with a daemon](docs/pictures/daemon.png) | ![The Tiiny's models](docs/pictures/tiiny.png) |

- **Regular mode**: chat with your Tiiny's models from anywhere, and download, load, unload and delete them.
- **DAEMONS mode**: choose a daemon from [DAEMONS](https://github.com/CodeMusic/DAEMONS), a game, and talk with it. It has a
  personality and moods, a voice your Tiiny makes, and a song of its own. Now and then it looks up and says something in a
  bubble: a few symbols, each on its note, an announcement under a 📣, or words in its own voice behind a speech key. Say **DAY-mons**.
- **Commands**: words you type on your phone make your home computer do something: run a script, open a page.
- **When your Tiiny is away**, another AI at home, or the iPhone's own, can answer instead. You choose which.

There is no account, no subscription and no company in the middle but the one whose tunnel you choose.
[PRIVACY.md](PRIVACY.md) says where everything goes.

**Where it is up to:** it works, it is new, and it isn't in the App Store. To have the app now you need a Mac, to
[build it yourself](#build-the-app-yourself).

## What you need

- A **Tiiny Pocket**, on your home network.
- A **home computer** that stays on: macOS, Linux or Windows, with **Python 3.9 or newer**. Nothing else to install.
- An **iPhone** with iOS 16.4 or newer.
- A way to give the gateway an `https` address. With Tailscale, only your own devices can reach it; or it can be public.

```
 iPhone  --https-->  Tailscale, or a tunnel  -->  the gateway (your home computer)  -->  your Tiiny
```

## Set it up, in order

This is the short form. **[The setup guide](docs/setup/guide.md)** has every step, what you should see, and how to undo it.

**1. Get the gateway** (home computer). Use git, or the green Code button's *Download ZIP*:

```sh
git clone https://github.com/CodeMusic/the-tiiny-daemons.git
cd the-tiiny-daemons/gateway
```

On a Mac, don't leave it in Downloads, Desktop or Documents: macOS guards those, and step 5 may not work from there.

The commands below are for macOS and Linux. **On Windows, type `py` wherever you see `python3`.**

**2. Give it your Tiiny's key.** The key is in **TiinyOS > Settings > API Key**. Setup asks for your Tiiny's address, then the
key, which doesn't show as you paste it:

```sh
python3 -m tiinygate setup
python3 -m tiinygate serve        # leave this running
```

**3. Give it an address you can reach away from home.** Put [Tailscale](https://tailscale.com/download) on the home computer and
on your iPhone, signed in to the same account. Then, in a second terminal window:

```sh
tailscale serve --bg 4710
```

It prints an address like `https://my-computer.tail1234.ts.net`, which **only your own devices on Tailscale can reach**. Open it
with `/health` after it, on your phone: it should say `{"gateway": "tiiny-daemons", "version": 1}`.
[Every way, step by step](docs/setup/tunnels.md), with two public ones for a phone without Tailscale.

**4. Pair your iPhone.** In that second window, in the same `gateway` folder:

```sh
python3 -m tiinygate pair         # or: pair --chat-only, for someone who should only chat
```

Type the address and the code into the app. The code is good for ten minutes and one phone.

<img src="docs/pictures/connect.png" alt="The app's first screen, asking for an address and a pairing code" width="260">

**5. Have it start by itself** when you log in. First stop the one you started in step 2 (Ctrl+C in its window). Then:

```sh
python3 -m tiinygate start-at-login
```

### Just looking?

`python3 -m tiinygate demo` is the gateway over a **pretend Tiiny**. It prints a code, and forgets everything when you stop it.

## When your Tiiny is away

If it is off, busy or silent, the gateway can ask another AI service you run, such as one on a desktop computer:

```sh
python3 -m tiinygate minds add
```

On the phone, **Settings > If the Tiiny is away** says who may answer: other minds at home, minds that leave home (off until
you turn it on, and it warns you; never from a chat-only phone), and this iPhone. An answer that isn't your Tiiny's says whose it is.

The iPhone's own AI needs an iPhone with Apple Intelligence turned on, and answers more simply. Its own voice needs nothing.

## Commands

```sh
python3 -m tiinygate settings
```

opens a page on the home computer, where you make them: **When** I type these words, **Do** this. They can't be made or
changed from a phone, and only words a person types set one off, never words an AI wrote. [How to make them](docs/setup/commands.md).

![The commands page](docs/pictures/commands.png)

## Experiments

Off until you turn them on in the app's **Settings > Experiments**: new songs a daemon sings, videos your Tiiny makes, and
skills that run on your home computer. They need a music or video model on your Tiiny, can take up to an hour, and may not
always work. [More about them](docs/setup/commands.md#experiments).

## When something doesn't work

Two checks find most of it: is `serve` still running, and does `https://YOUR-ADDRESS/health` answer in your phone's browser?
Then see [troubleshooting](docs/setup/troubleshooting.md), which goes by what the app or the gateway says.

Lost your phone? `python3 -m tiinygate phones` lists them, and `python3 -m tiinygate revoke "Its name"` shuts one out.

## Build the app yourself

You need a Mac with Xcode, Node 22, CocoaPods and about 10 GB free. To try it in the simulator:

```sh
cd the-tiiny-daemons/app
npm ci
npx expo prebuild -p ios
npx expo run:ios --configuration Release
```

To put it on your own iPhone, plug it in and end that last line with `--device`. Apple asks for an Apple ID to sign it with:
in `app/app.json`, change `bundleIdentifier` to a name of your own and take out `appleTeamId`; run `prebuild` again; then open
`app/ios/TiinyDaemons.xcworkspace` in Xcode and choose your team. With a free Apple ID it has to be put back on every seven days.

More is in [app/README.md](app/README.md).

## What is tested

The gateway and the app each have automated tests, and the app has been used in the iOS simulator against the pretend Tiiny.
The gateway has been run on macOS. **Windows, Linux, Tailscale and the tunnels have been written from their own documentation and not
tried**; if one fails for you, please [say so](https://github.com/CodeMusic/the-tiiny-daemons/issues).
