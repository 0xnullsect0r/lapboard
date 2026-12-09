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
`dist/Lapboard-<v>-play.aab`, plus `dist/Lapboard-<v>-mapping.zip` (R8 mapping of both flavours:
`playRelease/mapping.txt`, `githubRelease/mapping.txt`); the release job attaches all three and
its `SHA256SUMS` covers them.

Without the key secrets (forks, local builds) both are signed with the debug key, as before: the
APK installs but can't update a release install, and Play rejects the debug-signed AAB.

### CI publishing to Google Play

The `play` job uploads the bundle on every plain `vX.Y.Z` tag with
[`r0adkll/upload-google-play`](https://github.com/r0adkll/upload-google-play) (pinned to the
v1.1.5 commit) through the Google Play Developer API:

| Input | Value |
| --- | --- |
| packageName | `dev.nullsect0r.lapboard` |
| releaseFiles | `Lapboard-<v>-play.aab` |
| track / status | `alpha` (the closed test "Alpha") / `completed`: rolled out to the testers at once, no manual step in Play Console. Play still reviews it before testers see it. |
| releaseName | the tag |
| mappingFile | `app/build/outputs/mapping/playRelease/mapping.txt` (Play retraces crash and ANR stack traces with it) |
| debugSymbols | `native-debug-symbols.zip`: AGP's (`ndk.debugSymbolLevel = SYMBOL_TABLE`) when it produces one; the bundled `.so` files are prebuilt (CameraX, androidx graphics) and already stripped, so usually CI zips the `.so` files themselves (`<abi>/<lib>.so`), which Play accepts |
| whatsNewDirectory | `distribution/whatsnew/whatsnew-en-US`, made by `scripts/play-whatsnew.py <tag>`: the subjects of the commits since the previous plain tag that touched `apps/android` (else all commits), "• " per line, cut at Play's 500 characters on a line boundary |

**versionCode** = X·10000 + Y·100 + Z from the tag (`LAPBOARD_VERSION_CODE`, the same rule the
self-updater compares, [updates.md](updates.md)). Each tag therefore uploads once: Play refuses a
versionCode it has already seen, so re-running the job for a tag fails at the upload (harmless;
the bundle is already there). A pre-release tag (`v1.2.3-rc.1`) has the same code as `v1.2.3`,
so the job skips it with a notice instead of using up the plain release's code. To ship a fix,
tag the next patch version.

**Credentials**: the repository secret `PLAY_SERVICE_ACCOUNT_JSON` holds the JSON key of a
Google Cloud service account that is invited in Play Console (Users and permissions) with access
to this app ("Release to testing tracks" and "Manage testing tracks"; add "Release to production"
when production opens). The Google Play Android Developer API must be enabled in its Cloud
project. Without the secret (forks, or before it's set up) the job ends with a notice
"Google Play upload skipped" and the rest of the release goes on.

**Key rotation** (yearly, or at once if the key leaks):

1. Google Cloud console → IAM → Service accounts → the Play service account → Keys → Add key →
   JSON. Download it.
2. `gh secret set PLAY_SERVICE_ACCOUNT_JSON < key.json` (or Settings → Secrets → Actions), then
   delete the local file.
3. Delete the old key in the same Keys page. The Play Console invitation stays; it belongs to the
   account, not the key.
4. Next tag's `play` job confirms it (or re-run the last one: it fails only at "version code
   already used", which shows the login worked).

A leaked key can only publish to this app's tracks (with the permissions above); it can't touch
the app signing key, which Play holds (Play App Signing, below).

The upload key (`release.jks`) is separate: it signs the bundle before the upload and is in the
`ANDROID_*` secrets.

## R8 (shrinking and obfuscation)

Release builds of both flavours run R8 (`isMinifyEnabled`, `isShrinkResources`,
`proguard-android-optimize.txt` + `app/proguard-rules.pro`). Most libraries bring their own
rules (Room, WorkManager, OkHttp/okio, CameraX, Media3, coroutines, lifecycle, Play app-update);
`proguard-rules.pro` adds what R8 can't see: the Shizuku user service `FileService` and the
`IFileService` AIDL interface (started by class name in Shizuku's shell-user process), Shizuku
itself, workers kept by name (WorkManager stores class names across updates), osmdroid (reflective
tile providers), and `dontwarn`s for optional classes. Stack traces from release builds are
retraced with the mapping file (`retrace mapping.txt trace.txt`, from the release's
`-mapping.zip`, or automatically in Play Console).

After changing dependencies or the rules, check a minified build on an emulator (launch,
Settings, pair screen, Demo drive, a short recording with `adb emu geo fix`, session review,
share and export) and look for `ClassNotFoundException` / `NoSuchMethodError` in logcat.

## Edge-to-edge and large screens

- **Edge-to-edge** (Android 15 deprecates `Window.setStatusBarColor`/`setNavigationBarColor`,
  `systemUiVisibility`, the bar-colour theme attributes and the SHORT_EDGES/DEFAULT cutout modes):
  `MainActivity` calls `enableEdgeToEdge` with dark transparent bars and every screen pads by
  window insets (`AppShell`: `safeDrawing` / `statusBars` / `navigationBars`). The theme sets no
  bar colours. The recording screen hides the bars with `WindowInsetsControllerCompat` and asks
  for cutout mode ALWAYS (API 30+). The deprecated calls that remain in the dex are inside
  androidx (activity's `EdgeToEdgeApi26/29/35`, core's `WindowInsetsControllerCompat` for API < 30,
  CameraX `ContextUtil`) and Play Core's dialog activity, on their old-API paths; Play Console may
  keep listing those until the libraries drop them.
- **Large screens** (Android 16 ignores orientation and resizability locks at ≥ 600 dp): the
  manifest locks nothing. The recording screen asks for landscape at runtime only when the
  smallest width is under 600 dp (`ui/common/WindowMode.kt`); tablets, unfolded foldables and
  desktop windows keep their orientation and size. The shell switches between the bottom bar
  (portrait) and the nav rail (landscape) by the window's shape.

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
  - Personal info → **Email address** (the account, created on the website; the app links to it). **Name** too (optional at signup).
  - Device or other IDs → **No** (the CSV header carries the phone's make/model and Android
    version for the session file, not an identifier).
  - App activity / diagnostics / analytics → **No** (no analytics or crash reporting SDKs).
- Sensor data (accelerometer, gyroscope, barometer) goes into the session CSV with the GPS; Play
  has no separate type for it; it is part of the uploaded session.

**As submitted 2026-12-09** (Play Console → App content → Data safety, sent for review):

- Collects data: Yes. Shared with third parties: No. Encrypted in transit: Yes (all default
  endpoints are HTTPS; cleartext is only possible if the user points the hidden custom-server
  setting at an `http://` LAN address). Account creation: username, password and other
  authentication (website signup, 2FA). Delete account URL
  `https://lapboard.nullsect0r.dev/delete-account`, delete data URL `…/delete-account#data`.
- Every type is collected, not shared, optional:
  - Personal info → **Name** (optional field at website signup) and **Email address**: App
    functionality, Account management (+ Fraud prevention/security for email); not ephemeral.
  - Location → **Precise location**: sessions, live, and Navigate's route start/end/reroute
    position sent to FOSSGIS OSRM; not ephemeral.
  - Location → **Approximate location**: Navigate's search sends Nominatim a ±1° viewbox around
    the phone; the map tile requests (Esri ArcGIS for the satellite/street maps, OpenFreeMap for
    Navigate) reveal the area being viewed. App functionality; **not ephemeral** (the public
    services keep request logs that Lapboard doesn't control).
  - Photos and videos → **Videos**; Audio → **Voice or sound recordings**: App functionality.
  - App activity → **In-app search history** (Navigate search text to Nominatim; App
    functionality, not ephemeral) and **Other user-generated content** (session titles and notes,
    track names/definitions; App functionality).
- Not declared: device IDs, analytics, crash logs (no SDKs), files, contacts. Routing, search and
  tiles use the public services above (no self-hosting planned), which is not "sharing" under
  Play's rules: the app calls them directly on the user's request, without an account or
  device identifier.

## Store listing

`apps/android/store/`: `listing.md` (texts, category, contact), `icon-512.png`,
`feature-graphic.png`, `screenshots/phone-*.png` (emulator, synthetic data only),
`tools/` (generators and `check_listing.py` for Play's limits).

## Testing track

Personal developer account: a closed test with at least 12 testers opted in for 14 days is
required before production access. Plan: internal testing (owner) → closed testing (≥ 12
testers, 14 days) → apply for production / open testing.
