# kindahired on Google Play

The Android app (`apps/android`, see [android.md](android.md)) is published on Google Play under the
**kindavishal** developer account (a personal account). Its listing is written to match the
Microsoft Store one ([windows-store.md](windows-store.md)): the same description, the same promise,
and images in the same look.

## What's ready in the repo

| What | Where |
|---|---|
| Signed app bundle | `apps/android`: `./gradlew bundleRelease` → `app/build/outputs/bundle/release/app-release.aab` |
| App icon, 512×512 PNG | `store-listing/play/out/icon-512.png` |
| Feature graphic, 1024×500 | `store-listing/play/out/feature-graphic.jpg` |
| Phone screenshots, 1080×1920 | `store-listing/play/out/phone-1.jpg` … `phone-5.jpg` |
| Tablet screenshot, 1920×1200 (7-inch and 10-inch) | `store-listing/play/out/tablet-1.jpg` |
| The images' source | `store-listing/play/render.mjs` and the emulator captures in `store-listing/play/captures/` |

Re-render the images with `node store-listing/play/render.mjs` after changing a capture or a line.

## The upload key

The bundle is signed with the **upload key**: `/Volumes/Cache/android-toolchain/keys/kindahired-upload.jks`
(alias `upload`), with its password in `apps/android/local.properties`. Neither is in git. **Back up
both together** (a password manager is a good place). Google re-signs what's published with its own
app signing key (Play App Signing), so a lost upload key can be replaced, but only by asking Google
to reset it.

Upload key certificate, SHA-256:
`D3:6B:DF:C0:7E:AC:45:57:0E:C4:2A:83:3F:FF:24:4D:CE:9A:12:AC:C9:04:B1:40:8F:E7:97:D1:BD:52:CA:E2`

## 1. Create the app

Play Console › **Create app**:

- **App name:** kindahired
- **Default language:** English (United Kingdom), en-GB (the copy uses Indian English, closest to en-GB)
- **App or game:** App. **Free or paid:** Free.
- **Declarations:** the Developer Program Policies, and US export laws. These are yours to accept.

## 2. Testing comes first (a personal account rule)

New personal accounts must run a **closed test with at least 12 testers, opted in for 14 days in a
row**, before Play allows a production release. Early access fits this:

1. **Testing › Closed testing**: the default "Closed testing - Alpha" track, available in every
   country (only testers can install it).
2. **Testers:** the Google Group **kindahired@googlegroups.com**, set so anyone can join. Feedback
   goes to hired@kindavishal.dev. Testers join with the Google account on their phone, which may not
   be the email they use for kindahired.
3. **Create release:** upload `app-release.aab`. Release name `0.1.1 (2)` (the first upload, `0.1.0 (1)`, was
   refused: Play now requires target API 36). Release notes: "First
   release: your kindahired dashboard on Android, with alerts that replace the Telegram bot."
4. **New people get access by themselves:** with `ANDROID_TESTERS_GROUP_URL=https://groups.google.com/g/kindahired`
   in hub.env, the "You're in" email that approving someone sends carries two links: join the group,
   then join the test (https://play.google.com/apps/testing/com.kindavishal.kindahired). People
   approved before that need the two links sent once by hand. Testers must stay opted in for 14 days.
5. After 14 days, **Apply for production** from the Dashboard, answering Play's questions about the test.

Each later build: raise `versionCode` (and `versionName`, SemVer) in `apps/android/app/build.gradle.kts`.

## 3. Set up your app (Dashboard › "Set up your app")

### App access
All of the app needs a kindahired account, and sign-in is a one-time code sent by email. Choose
**All or some functionality is restricted** and add instructions:

> kindahired needs a kindahired account. Test account: <email>. Sign-in sends a 6-digit code to that
> email; email hired@kindavishal.dev and we'll send it within working hours.
> The app works with the kindahired desktop app on a computer, which does the AI work. Without it,
> the app shows "Your computer isn't connected"; tasks and roles still show, and that's expected.

Create the test account first (add-person on the hub, with an inbox you can read). As with the
Microsoft Store, if review fails on sign-in, ask me to add a reviewer sign-in (a fixed code for one
test address).

### Ads
No, the app has no ads.

### Content rating
Fill in the IARC questionnaire: category **Utility, productivity, communication or other**. No
violence, sexual content, profanity, drugs or gambling. It doesn't let people talk to each other in
the app, doesn't share location, and has no purchases. The usual result is Everyone / 3+.

### Target audience
**18 and over** (it's for people looking for work). The app isn't designed for children.

### News app, COVID-19, government, financial features, health
No to each.

### Data safety

- **Does the app collect or share user data?** Yes, it collects (it doesn't share).
- **Encrypted in transit:** Yes. **Can people ask for their data to be deleted?** Yes.
- **Collected:**

  | Data type | Collected for | Optional? |
  |---|---|---|
  | Personal info › Email address | Account management, App functionality | Required |
  | Personal info › Other info (profile, notes, target roles, people connected with roles) | App functionality | Required |
  | Messages › Emails (job-related mail, if Google is connected) | App functionality | Optional |
  | App activity › Other actions (tasks marked done, roles prepared or skipped) | App functionality | Required |
  | Device or other IDs (the push token) | App functionality | Required |

  Processed only to provide the app's features; not used for ads or analytics; not shared. (Data
  sent to service providers that work on kindahired's behalf, such as Google for push, doesn't count
  as sharing.)
- **Account deletion URL:** https://kindahired.kindavishal.dev/privacy.html#how-long-it-s-kept-and-deleting-it

### Privacy policy
https://kindahired.kindavishal.dev/privacy.html (it covers the Android app as of 30 November 2026;
deploy the site first).

### App category and contact
- **Category:** Productivity. **Tags:** Productivity, Business, Job search if offered.
- **Email:** hired@kindavishal.dev. **Website:** https://kindahired.kindavishal.dev

## 4. Main store listing

- **App name:** kindahired
- **Short description** (80 at most, 75 used):

  > Every job posting, turned into a pack you can act on. You still press send.

- **Full description:**

  > kindahired turns every job posting into a pack you can act on: an honest fit read, the real apply
  > link, a tailored resume, a cover note, and the right people to contact with drafted messages. It
  > prepares everything; you still press send.
  >
  > The Android app is where you act on it:
  > • Home shows one next move first: interviews, then people waiting on you, then roles closing soon. Swipe a task right when it's done, left for later.
  > • Every new role arrives as a notification with Prepare my application, Skip and Posting closed right on it. Answer a form's questions from the notification too.
  > • A ready pack has your resume, cover note and form answers, each one tap to copy, and the button that opens the application.
  > • Reach the right people: copy the drafted note and open their LinkedIn profile in one tap.
  > • Share a posting or a careers page from any app to add it.
  > • Autofill fills a company's job form from that role's pack. It never presses Submit.
  > • An Up next widget, and a layout for tablets and foldables.
  >
  > kindahired never applies, sends a message or follows up for you.
  >
  > You need:
  > • a kindahired account (early access: request one at kindahired.kindavishal.dev)
  > • the kindahired desktop app on your computer, with Claude Code signed in to your Claude account.
  >   The computer does the AI work, with your own Claude plan; the phone is where you act on it.

- **App icon:** `icon-512.png`. **Feature graphic:** `feature-graphic.jpg`.
- **Phone screenshots** (in this order): `phone-1.jpg` (the pack), `phone-2.jpg` (Home),
  `phone-3.jpg` (the notification), `phone-4.jpg` (people), `phone-5.jpg` (works with your computer).
- **7-inch and 10-inch tablet screenshots:** `tablet-1.jpg` in both. (Play's large-screen quality
  checks look for these.)

## 5. After it's live

Send me the Play link and I'll add a Google Play button next to the desktop downloads on the site
and on the hub's "Get the app" page.
