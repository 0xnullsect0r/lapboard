# Android Auto on Google Play (Lapboard)

Plan: [PLAN-ANDROID-AUTO.md](../../../PLAN-ANDROID-AUTO.md). Closed testing (Alpha) first: its Android
Auto review is non-blocking, so the verdict arrives before anything depends on it (decision 3: if
rejected, Android Auto stays in the GitHub build while appealing).

## Play Console

1. Test and release → Advanced settings → Form factors → Add form factor → **Android Auto**, accept
   the Android Auto terms. The car app ships in the same AAB as the phone app (no separate track).
2. The next `vX.Y.Z` tag uploads to Alpha as usual (release.yml `play` job); Play runs the Android Auto
   review on that release.
3. Paste the review notes below where Play asks for testing instructions (App content → App access,
   and the form-factor page if it asks).

Car screenshots (DHU, 1280×720): `screenshots/car-1-track.png` … `car-4-idle.png`. Play's listing has
no Android Auto screenshot slot; they are for the review notes, the website and the changelog.

## Category and permissions

- Category `androidx.car.app.category.NAVIGATION`; `NAVIGATION_TEMPLATES`, `ACCESS_SURFACE`;
  `minCarApiLevel` 7 (`MapWithContentTemplate`). No cluster. No `MAP_TEMPLATES`.
- Release host validation: the Car App Library's allow-list (`hosts_allowlist_sample`).

## Review notes (paste as is, ≤ 500 characters per field where Play limits it)

> Lapboard is a lap timer and navigation app. On Android Auto it shows turn-by-turn directions for
> Navigate trips (Record tab → Navigate on the phone; voice "navigate to … with Lapboard" also
> works) and, on a race track, corner-by-corner guidance on a map of the circuit. To test without
> a car or track: turn on Settings → Android Auto on the phone, connect, and start the
> desktop head unit's test-drive mode (or phone Settings → About → Demo drive): a simulated car
> drives a demo circuit with corner calls. Lap times are template text, never drawn on the map.
> The car screen is view-only; recordings start and stop on the phone.

## Navigation-category checklist (Android for Cars quality, NF-*)

| | Where |
|---|---|
| NF-1 turn-by-turn | Navigate trips (`CarNav`), track corner calls (`CarTrack`, `NavigationManager.updateTrip`) |
| NF-2 map + drive info only on the surface | `CarMap`: map, route, track, car; times in `PaneTemplate` |
| NF-3 notifications | `CarNotify` (CarAppExtender) while another app has the car screen |
| NF-4 next-turn to the car's displays | `NavigationManager.updateTrip` |
| NF-5 yield to other navigation apps | `onStopNavigation` → directions hidden until a new trip |
| NF-6 navigation intents | `CarDestination` (`androidx.car.app.action.NAVIGATE`, geo:) |
| NF-7 test-drive mode | `onAutoDriveEnabled` → `CarDemo` (Demo drive) |
