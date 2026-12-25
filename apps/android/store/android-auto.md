# Android Auto on Google Play (Lapboard)

Plan: [PLAN-ANDROID-AUTO.md](../../../PLAN-ANDROID-AUTO.md). Closed testing (Alpha) first: its Android
Auto review is non-blocking, so the verdict arrives before anything depends on it (decision 3: if
rejected, Android Auto stays in the GitHub build while appealing).

## Play Console

1. Nothing to switch on. Play Console's form factors (Advanced settings → Form factors, checked
   2026-12-16) list Android TV, Wear OS, Android Automotive OS and Play Games on PC, not Android
   Auto: Play finds the car app in the bundle's manifest (`com.google.android.gms.car.application`,
   the `androidx.car.app.CarAppService` with the NAVIGATION category) and reviews it with the release.
2. The next plain `vX.Y.Z` tag uploads to Alpha (release.yml `play` job). Note that the same tag also
   cuts the GitHub release (the APK's self-updater) and moves the server images' `:latest`.
3. If Play asks for testing instructions (App content → App access, or a review message), paste
   the review notes below.

Car screenshots (DHU, 1280×720): `screenshots/car-1-track.png` … `car-4-idle.png`. Play's listing has
no Android Auto screenshot slot; they are for the review notes, the website and the changelog.

Day and night (checked on the DHU 2026-12-16, `isDarkMode` false then true): Android Auto draws its
cards dark in both, and picks the contrast-safe colour of each `CarColor.createCustom` pair, so the
sector, PB and delta colours (`CarText`) show in both modes and no "contrast safe" warnings appear.
The car map follows day/night: `lapboard-day.json` by day, the dark style at night (PR #1).

## Category and permissions

- Category `androidx.car.app.category.NAVIGATION`; `NAVIGATION_TEMPLATES`, `ACCESS_SURFACE`;
  `minCarApiLevel` 7 (`MapWithContentTemplate`). No cluster. No `MAP_TEMPLATES`.
- Release host validation: the Car App Library's allow-list (`hosts_allowlist_sample`).

## Review notes (paste as is, ≤ 500 characters per field where Play limits it)

> Lapboard is a lap timer and navigation app. On Android Auto it shows turn-by-turn directions for
> Navigate trips (Record tab → Navigate on the phone; voice "navigate to … with Lapboard" also
> works) and, on a race track, corner-by-corner guidance on a map of the circuit. To test without
> a car or track: turn on Settings → Android Auto on the phone and connect. For the circuit view,
> phone Settings → About → Demo drive: a simulated car drives a demo circuit with corner calls.
> Lap times are template text, never drawn on the map.
> Route preview: say "Navigate to Salem" (or tap Search on the car's main screen and pick a
> result). The car shows the routes on the map, each row led by its travel time; "Go · records GPS"
> begins turn-by-turn guidance (and a GPS recording). With test-drive mode on, Go reads "Go · test drive" and its trip is driven
> by a simulated car along the route. The car map is light by day and dark at night.

## Navigation-category checklist (Android for Cars quality, NF-*)

| | Where |
|---|---|
| NF-1 turn-by-turn | Navigate trips (`CarNav`), track corner calls (`CarTrack`, `NavigationManager.updateTrip`) |
| NF-2 map + drive info only on the surface | `CarMap`: map, route, track, car; times in `PaneTemplate` |
| NF-3 notifications | `CarNotify` (CarAppExtender) while another app has the car screen |
| NF-4 next-turn to the car's displays | `NavigationManager.updateTrip` |
| NF-5 yield to other navigation apps | `onStopNavigation` → directions hidden until a new trip |
| NF-6 navigation intents | `CarDestination` → `CarSearchScreen` / `CarRouteScreen` (results, `RoutePreviewNavigationTemplate`, Go) |
| NF-7 test-drive mode | `onAutoDriveEnabled` → the next car trip is simulated along its route (`DemoDrive.along`; Go reads "Go · test drive"; one trip per enable) |

## Review history

- 2026-12-22, warnings on the v0.18.x car app (Policy status, "App updates with these issues will be
  rejected"): *No night mode* (the map was always dark) and *Navigation functionality* ("navigate to X"
  only filled in the phone's plan). Fixed in PR #1 (aa-review-fixes): `lapboard-day.json` by day
  (`CarDay`, `CarContext.isDarkMode`), and the navigate intent answered on the car (`CarTrip.kt`). The route preview became a
  `RoutePreviewNavigationTemplate` (fc7a176, checked on the DHU 2026-12-24).
