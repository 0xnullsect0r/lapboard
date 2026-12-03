"""Timing must not use positions extrapolated outside the GPS fixes (synthetic data only)."""
import math

from lapboard_worker import overlay

HEAD = ('"Time","UTC Time","Lap","Sector","Predicted Lap Time","Predicted vs Best Lap","GPS_Update","GPS_Delay",'
        '"Latitude","Longitude","Altitude (m)","Altitude (ft)","Speed (MPH)","Heading","Accuracy (m)","Accel X",'
        '"Accel Y","Accel Z","Brake (calculated)","Barometric Pressure (PSI)","Pressure Altitude (ft)"')
LAT0, LON0 = 10.0, 20.0
M = 1 / 111320.0  # degrees of latitude per metre


def _csv(tmp_path, rows):
    p = tmp_path / "s.csv"
    lines = ["# RaceRender Data: Lapboard test", HEAD]
    for t, gps, north in rows:
        lines.append(f"{t:.3f},{1.7e9 + t:.3f},0,0,0,0,{gps},0,{LAT0 + north * M:.7f},{LON0:.7f},0,0,60,0,5,0,0,0,0,14.7,0")
    p.write_text("\n".join(lines) + "\n")
    return str(p)


def test_gps_span_is_first_to_last_fix(tmp_path):
    # Lapboard CSVs start at the first video frame; the first fix comes later (here 0.13 s).
    rows = [(0.0, 0, 0)] + [(0.13 + i * 0.1, 1, 100 + i * 3) for i in range(30)] + [(3.2, 0, 187)]
    tel = overlay.Telemetry(_csv(tmp_path, rows))
    assert tel.gps_span[0] == 0.0  # row 0 always counts as a fix (TrackAddict's first row is one)
    assert math.isclose(tel.gps_span[1], 0.13 + 29 * 0.1, abs_tol=1e-6)


class _Fake:
    """Positions that, extrapolated before the first fix at 1.0 s, run through the point at 0.5 s."""
    unit = "MPH"
    gps_span = (1.0, 10.0)
    t = [0.0, 10.0]

    def lat_f(self, t):
        return LAT0 + (t - 0.5) * 30 * M

    def lon_f(self, t):
        return LON0 + 0 * t

    def spd_f(self, t):
        return 67 + 0 * t

    def hd_f(self, t):
        return 0 * t


def test_no_pass_from_extrapolated_positions():
    p = {"lat": LAT0, "lon": LON0, "radius": 10}  # the first fix (15 m on) is outside it
    assert overlay.point_passes(_Fake(), p) == []
    inside = _Fake()
    inside.gps_span = (0.0, 10.0)  # the same pass inside the fixes is timed
    passes = overlay.point_passes(inside, p)
    assert len(passes) == 1 and abs(passes[0] - 0.5) < 0.01
