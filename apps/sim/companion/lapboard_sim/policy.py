"""Which laps' video leaves the PC (docs/spec/sim.md, "What gets uploaded")."""


def choose_laps(laps: list[dict], mode: str, pb: float | None = None, max_clips: int = 5) -> list[int]:
    """`laps`: [{num, timeS, valid, starred}]. mode 'best' = the session's best valid lap, every lap
    faster than your PB on this track and car, and starred laps; 'all' = every lap; 'none' = no video.
    At most `max_clips` (the server's limit), keeping starred, then the fastest."""
    if mode == "none" or not laps:
        return []
    if mode == "all":
        chosen = [l for l in laps]
    else:
        valid = [l for l in laps if l.get("valid", True)]
        chosen = []
        if valid:
            chosen.append(min(valid, key=lambda l: l["timeS"]))
        else:
            # nothing valid (every lap cut, or autopilot): still keep the fastest lap's video
            chosen.append(min(laps, key=lambda l: l["timeS"]))
        if pb:
            chosen += [l for l in valid if l["timeS"] < pb]
        chosen += [l for l in laps if l.get("starred")]
    seen, uniq = set(), []
    for l in chosen:
        if l["num"] not in seen:
            seen.add(l["num"])
            uniq.append(l)
    uniq.sort(key=lambda l: (not l.get("starred"), not l.get("valid", True), l["timeS"]))
    return sorted(l["num"] for l in uniq[: max(1, max_clips)])
