# The Android app

`apps/android` is kindahired for Android: Kotlin and Jetpack Compose, built from the design in
`design/android` (review PR #15). It replaces the Telegram bot on the phone and does what a bot
can't: buttons that do the task (copy a note and open LinkedIn, open the Gmail thread), swipe to
clear tasks, a share target, an Up next widget, and autofill on job forms. Like everything else,
it prepares; the person acts. Autofill never presses Submit.

The phone works with the kindahired app on the person's computer, which runs the AI. The app says
so up front, and its first setup step is connecting the computer.

## How it talks to the hub

```
phone ──HTTPS──▶ gateway ──▶ that person's engine
                   │           /api/mobile/…   (src/web/mobile-api.ts)
                   │
                   └─ /mobile/signin, /mobile/signin/code   (the same email code as the website)
```

- **Sign-in.** The email code gets a session token, sent as `Authorization: Bearer`. The gateway
  checks it, drops it, and marks the request as the app's (`x-kindahired-mobile`) before passing it
  to the person's engine. A cookie never opens the app's API, and a client can't forge the mark.
  The phone keeps the token encrypted with an Android Keystore key.
- **Buttons.** The app's buttons carry the bot's own codes (`o:build:12`, `a:done:7`, …). A tap
  posts the code to `/api/mobile/act`, which runs the bot's `handleIncoming`, so every button the
  bot has works in the app, with the same reply.
- **Alerts.** Where alerts go is the person's choice (`alerts.channel`: `app`, `both` or
  `telegram`; Settings in the app). With the app chosen and a phone registered, every message the
  bot sends is kept as an alert with its buttons (`app_alerts`), and the phone gets a push ping.
  The ping carries only the alert's id; the phone fetches the message over the signed-in API, so
  job details never pass through Google. Edits the bot makes to a message (a card after Skip)
  update the alert in place.
- **Push.** Engines ask the router (`jhPush`), which holds the Firebase key, the way it holds the
  bot token. Without Firebase, the phone registers as `poll:…` and checks for alerts when the app
  opens and every 15 minutes.

## Building

Needs JDK 17 and the Android SDK (platform 35). On the maintainer's Mac they live in
`/Volumes/Cache/android-toolchain`:

```bash
source /Volumes/Cache/android-toolchain/env.sh
cd apps/android
./gradlew assembleDebug          # app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest      # autofill matching, JSON models
./gradlew assembleRelease        # minified; signed when the settings below are set
```

Settings go in `apps/android/local.properties` (not in git), or the matching environment variables
(`kindahired.hubUrl` → `KINDAHIRED_HUBURL`):

| Setting | What |
|---|---|
| `kindahired.hubUrl` | The hub. Default `https://app-kindahired.kindavishal.dev` |
| `kindahired.firebase.appId`, `.apiKey`, `.projectId`, `.senderId` | The Firebase Android app (console › Project settings › Your apps). Empty: no push, the app polls |
| `kindahired.signing.storeFile`, `.storePassword`, `.keyAlias`, `.keyPassword` | The release signing key |

The hub side of push: `FCM_SERVICE_ACCOUNT` in `router.env` (see `deploy/hub/router.env.template`).

## Trying it on an emulator against a local hub

Debug builds may use plain HTTP to `10.0.2.2` (the emulator's address for your computer). Run the
gateway and an engine locally, then build with `KINDAHIRED_HUBURL=http://10.0.2.2:8787`. Sign-in
codes go wherever the gateway's `sendMail` sends them.

## Versions

The app follows SemVer like the desktop app. 0.1.0 is the first build; tag releases
`android-v<version>`.
