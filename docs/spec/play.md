# Google Play release

Owner request 2026-12-04: publish the app on Google Play (internal → closed → open testing →
production) without breaking the GitHub APK channel ([updates.md](updates.md)).

## Two store flavours, one app

`apps/android/app/build.gradle.kts` has a `store` flavour dimension:

| | `github` | `play` |
| --- | --- | --- |
| Built by release.yml as | `Lapboard-<v>.apk` (`:app:assembleGithubRelease`) | `Lapboard-<v>-play.aab` (`:app:bundlePlayRelease`) |
| `BuildConfig.STORE` | `"github"` | `"play"` |
| Updates | in-app self-updater from GitHub releases (`src/github/.../Updater.kt`, `UpdateDialog.kt`) | Google Play; Play In-App Updates (`com.google.android.play:app-update-ktx`) prompt |
| `REQUEST_INSTALL_PACKAGES`, `UpdateInstallReceiver` | yes (`src/github/AndroidManifest.xml`) | no: not in the manifest, the classes aren't compiled in |
| Settings → About → Check for updates | asks GitHub ("Up to date" / the update dialog) | opens the Play listing (`market://details?id=dev.nullsect0r.lapboard`, else `https://play.google.com/store/apps/details?id=…`) |

Both use applicationId `dev.nullsect0r.lapboard` and the same release key, so a phone can move
from the APK to Play (or back) without uninstalling, and either one updates the other. The app
code reaches the store-specific part only through `ui/StoreUpdates.kt` (one per flavour, same
API: `StoreUpdateHost(visible)`, `storeUpdateStatus()`, `checkForUpdates(ctx)`).

**Play update prompt** (`src/play/.../ui/StoreUpdates.kt`, rules in `PlayUpdatePolicy`): on
launch and on each resume the app asks Play whether an update is waiting. If one is, a dialog
"Update available: Lapboard X.Y.Z is on Google Play" with **Update** (Play's immediate update
screen; the listing when Play only allows a flexible one) and **Later** (not again this run).
Never shown over the recording screen. An immediate update interrupted half-way is resumed the
next time the app is in front (Play's rule), again never over the recording screen. Without the
Play Store (emulators, sideloaded copies) the check fails quietly.

The self-updater's contract is unchanged: the APK asset is still exactly `Lapboard-<version>.apk`
and `SHA256SUMS` lists it; `AppUpdate.pickApk` ignores the `.aab`.

## Release (release.yml)

The `apk` job builds both (`./gradlew :app:assembleGithubRelease :app:bundlePlayRelease`) with
the same `ANDROID_*` secrets, copies them to `dist/Lapboard-<v>.apk` and
`dist/Lapboard-<v>-play.aab`; the release job's `SHA256SUMS` covers both. The AAB is uploaded to
Play Console by hand (no Play API key in CI).

Without the key secrets (forks, local builds) both are signed with the debug key, as before: the
APK installs but can't update a release install, and Play rejects the debug-signed AAB.

versionCode = X·10000 + Y·100 + Z from the tag. A pre-release tag (`v1.2.3-rc.1`) gets the same
code as `v1.2.3`, so upload only one of them to Play (Play refuses a versionCode it has seen).

## Signing (Play App Signing)

No key changes. The owner enrols in Play App Signing with the **existing** release key
(`~/.config/lapboard/release.jks`, also in the repo secrets): Play Console → Test and release →
App integrity → App signing → "Use existing app signing key from Java keystore", download Play's
PEPK tool and encryption key, run it on the keystore and upload the encrypted output. The upload
key is the same keystore, so the CI-built `Lapboard-<v>-play.aab` uploads as is. Because Play
then signs with the same key the GitHub APK uses, the two stay interchangeable. Keep the keystore
backed up: losing it loses both channels (Play can reset an upload key, not this setup's GitHub
APK updates).

## Policy (as audited 2026-12-04)

Manifest permissions of the **play** build (merged):

| Permission | Why / where |
| --- | --- |
| INTERNET, ACCESS_NETWORK_STATE | uploads, track sync, live, share links; Wi-Fi-only upload rule |
| ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION | GPS lap timing while recording, and the Record tab's GPS check / nearest track (foreground). Coarse is required next to fine on Android 12+. No background location. |
| CAMERA | recording video; live video |
| RECORD_AUDIO | sound on the recording video (Audio setting); live mic |
| POST_NOTIFICATIONS | the recording and upload notifications |
| FOREGROUND_SERVICE + _LOCATION, _CAMERA, _MICROPHONE | `RecordingService` while recording (see below) |
| FOREGROUND_SERVICE_DATA_SYNC | WorkManager upload of a finished session (`UploadWorker.setForeground`) |
| WAKE_LOCK | partial wake lock while recording (screen off); WorkManager |
| RECEIVE_BOOT_COMPLETED | added by WorkManager (reschedules auto-sync / cleanup after a reboot) |
| `dev.nullsect0r.lapboard.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | added by androidx.core, app-internal |
| `moe.shizuku.manager.permission.API_V23` | added by the Shizuku library; only matters if the user installs Shizuku |

Not used anywhere (checked in `PlayFlavorTest`): ACCESS_BACKGROUND_LOCATION, QUERY_ALL_PACKAGES
(the only `<queries>` entry is the TTS engine intent), MANAGE_EXTERNAL_STORAGE, SCHEDULE_EXACT_ALARM
/ USE_EXACT_ALARM, SYSTEM_ALERT_WINDOW, REQUEST_INSTALL_PACKAGES (github build only).

Foreground service types (Play Console → App content → Foreground service permissions):

| Type | Service | User-facing trigger |
| --- | --- | --- |
| location | `RecordingService` | user taps Start on the Record tab (or volume-up / armed auto start): GPS lap timing must continue with the screen off or another app in front during a drive |
| camera | `RecordingService` | same recording, only when Video is on (or Live video): the dash-cam video continues with the screen off |
| microphone | `RecordingService` | same recording, only when Audio is on (or Live mic) |
| dataSync | WorkManager `SystemForegroundService` | uploading a recorded session (after Stop with auto-upload on, or Upload now), user-visible progress notification |

The service passes only the types in use (`RecordingService` checks the extras and the
permissions). The Demo drive starts no foreground service.

**Shizuku** (optional TrackAddict import): Shizuku is a separate app the user installs and starts
themselves. With it, Lapboard's `FileService` runs as the shell user and reads
`Android/data/com.hptuners.trackaddict/files` only, read-only (`Recordings.insideTrackAddict`
refuses anything else, `FileService` opens files read-only). Without it, the import screen
explains it's optional and offers TrackAddict's share menu instead. No other app's data is read.

**Account deletion**: Settings → Account → **Delete account** opens
`https://lapboard.nullsect0r.dev/account#delete` (the server's account page, re-auth with
password/2FA, deletes sessions, videos, tracks, cars, shares and phones). Play Console's "Delete
account URL" = the same address (it asks the user to sign in first). Settings → About and the pair
screen link the privacy policy (`/privacy`) and terms (`/terms`).

**Demo drive** (for reviewers without a car): Settings → About → **Demo drive (simulated)**
starts the recording screen with `DemoDrive`: a simulated car on "Demo Circuit", a made-up course
bundled in `assets/demo` (`store/tools/demo_circuit.py`), circuit timing with a synthetic
reference lap so deltas, sector colours, nav turn calls and the cluster all show. No camera, mic,
location permission, foreground service, live stream or upload; the files go to the cache and are
deleted on Stop, which returns to Settings. Hold the Stop button to end it.

## Data safety form (answers)

Everything below leaves the phone only after the user pairs it with an account (uploads, track
sync) or turns on Livestream; the app works offline without any of it. All traffic is HTTPS to
lapboard.nullsect0r.dev (a hidden "custom server" for self-hosters can point elsewhere).

- Does the app collect or share user data? **Yes, collects.** Shared with third parties: **No**
  (share links and live viewing are user-initiated, which Play doesn't count as sharing).
- Encrypted in transit: **Yes**. Users can request deletion: **Yes** (in-app link + website).
- Collected types (all: purpose **App functionality** (+ **Account management** for email),
  **not** processed ephemerally, collection **optional** (the user chooses to pair/upload)):
  - Location → **Precise location** (GPS traces in uploaded sessions, live position).
  - Photos and videos → **Videos** (the recording video; the server renders an overlay video).
  - Audio → **Voice or sound recordings** (audio track of the video when Audio is on; live mic).
  - Personal info → **Email address** (the account, created on the website; the app links to it).
  - Device or other IDs → **No** (the CSV header carries the phone's make/model and Android
    version for the session file, not an identifier).
  - App activity / diagnostics / analytics → **No** (no analytics or crash reporting SDKs).
- Sensor data (accelerometer, gyroscope, barometer) goes into the session CSV with the GPS; Play
  has no separate type for it; it is part of the uploaded session.

## Store listing

`apps/android/store/`: `listing.md` (texts, category, contact), `icon-512.png`,
`feature-graphic.png`, `screenshots/phone-*.png` (emulator, synthetic data only),
`tools/` (generators and `check_listing.py` for Play's limits).

## Testing track

Personal developer account: a closed test with at least 12 testers opted in for 14 days is
required before production access. Plan: internal testing (owner) → closed testing (≥ 12
testers, 14 days) → apply for production / open testing.
