# App self-update

Owner request 2026-12-03. From v0.13.0 the phone app updates itself from the latest GitHub release.

This is the **github** flavour only (the APK on GitHub releases). The Google Play build has no
self-updater, no install permission and no install receiver; Play updates it ([play.md](play.md)).

## Check

- On launch (once per app process) the app asks
  `https://api.github.com/repos/0xnullsect0r/lapboard/releases/latest` (unauthenticated, User-Agent
  `Lapboard-Android`). The launch check is silent when offline or rate-limited.
- A release is newer when its tag `vX.Y.Z` gives a larger versionCode (X·10000 + Y·100 + Z, the
  same formula as release.yml) than the installed one. Tags with suffixes (`-rc1`) are ignored.
  Local builds (versionCode 1) never offer updates.
- The APK is the asset `Lapboard-<version>.apk` (else the only `.apk`).
- Settings → About → **Check for updates** runs the check by hand and says "Up to date" or opens
  the dialog.

## Dialog

"Update available: Lapboard X.Y.Z is out (you have A.B.C)", the first ~600 characters of the
release notes, **Update** / **Later**. Later hides it until the next launch. Never shown over the
recording screen; a download already running carries on while recording and the dialog comes back
afterwards. While downloading: a progress line and "N of M MB", with **Hide**; then "Installing…".

## Install

- If Android hasn't allowed Lapboard to install apps, the dialog explains and opens
  "Install unknown apps" for Lapboard; returning with it allowed starts the update.
- The APK streams straight into a `PackageInstaller` session (no copy on disk) while its SHA-256
  is computed; it must match the release's `SHA256SUMS` line (if the file lists it) or the
  session is abandoned with "The download is damaged". Android also refuses an APK signed with
  another key, so only CI-signed releases can install.
- On Android 12+ the session asks for `USER_ACTION_NOT_REQUIRED`: the first update shows the
  system's "Update this app?" prompt (Lapboard isn't yet the installer of record); later updates
  install without it. The app restarts into the new version.
- Results arrive at `UpdateInstallReceiver`: pending user action → the system prompt is opened;
  failure → "Update failed" with the reason and **Try again**.
