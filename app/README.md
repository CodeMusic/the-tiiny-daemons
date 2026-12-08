# Tiiny Daemons, the app

An unofficial iPhone app for the Tiiny Pocket. Expo 57, React Native 0.86, TypeScript; iOS only.

You need a Mac with Xcode (with an iOS simulator), Node 22 and CocoaPods, and about 10 GB free.

```sh
cd app
npm ci
npm test           # the pure code under src/
npm run check      # the types
```

## Run it in the simulator

```sh
npx expo prebuild -p ios      # makes app/ios from app.json; never edit it or commit it
npx expo run:ios              # builds, installs and starts it, with Metro
```

With no Tiiny at hand, start a pretend one in another window, and type the address and code it shows into the app
(in the simulator, the address is `localhost:4710`):

```sh
cd gateway
python3 -m tiinygate demo
```

## Build one that carries its own JavaScript

```sh
npx expo prebuild -p ios
cd ios
xcodebuild -workspace TiinyDaemons.xcworkspace -scheme TiinyDaemons -configuration Release \
  -sdk iphonesimulator -destination "id=SIMULATOR-ID" -derivedDataPath /tmp/tiiny-build ONLY_ACTIVE_ARCH=YES
xcrun simctl install SIMULATOR-ID /tmp/tiiny-build/Build/Products/Release-iphonesimulator/TiinyDaemons.app
xcrun simctl launch SIMULATOR-ID com.codemusic.tiinydaemons
```

`xcrun simctl list devices` shows the simulator ids. If CocoaPods complains of its locale, put `LANG=en_US.UTF-8` first.

## Worth knowing

- The icon and the opening picture in `assets/` are drawn by `tools/draw_icon.py`; change that, not them.
- `modules/photo-pick` picks the profile picture. Expo's own picker and image tools do too, but link the camera's code and a library that
  comes without the privacy manifest Apple asks of it.
- iOS never asks for photos or the microphone. Their texts are in app.json because Expo's file and audio code mention both, and Apple
  refuses an upload without them.
- `plugins/withScenes.js` is what lets the app start when built with the iOS 27 SDK.
- `modules/pixels` draws a daemon's sprite sharp at any size (React Native's own picture smooths it). Like `phone-mind` it is native:
  after a change to it, build again.
- A colour comes from `src/theme/`: `themed()` for a screen's styles, `useColour()` for one on its own. They change with the daemon.
- `modules/phone-mind` is the iPhone's own AI (Apple's on-device model), which answers when home can't: iOS 26 or later with Apple
  Intelligence. A simulator has it if the Mac does, a few minutes after its first start; until then home's own error is shown.
- This phone's key to the gateway is in the keychain only (`src/store/key.ts`). Everything else is in SQLite on the phone.
- Plain http works for `localhost` only, for the simulator: the gateway answers nothing but its own computer. Everything else is https.
- Commands (`src/commands`): only what a person types, and presses Send on, may start one. `run.ts` says how that is kept so, and how to
  add a command built into the app.
- Speaking (`src/voice`): the Tiiny's voice model, a few sentences at a time, what it made being kept to hear again. Every word given to any
  voice has been through the companion's `sayable()`. If the Tiiny can't, another mind that speaks may, then the iPhone's own voice.
  `modules/sound-cut`, which is native, says when a call, Siri or headphones taken out should end it.
- Singing (`src/song`): a daemon's own verse, its melody made on the phone in small steps so that nothing freezes, with the sung voice over it
  where `tools/render_sung.py` has had one made (`data/sung`). `modules/sound-read`, which is native, decodes that.
- Songs to order (`src/song/full.ts`, `desk.ts`): the words are shown and said yes to first, then made at home as a job, always sung, with the
  daemon's melody behind. A singing door's bare voice has that laid under it here (`finish.ts`); ACE-Step brings its own music.
- `expo-asset` finds the sung voices. It is also listed to keep it at Expo's own version: left to itself, npm fetches a newer one for `expo-audio`, which won't build.
