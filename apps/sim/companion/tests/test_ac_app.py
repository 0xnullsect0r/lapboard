"""The AC app's pure part (apps/sim/ac-app/lapboard/lapboard_core.py), plus a Python 3.3 syntax
guard for every file AC loads (no f-strings, annotations or walrus)."""
import ast
import json
import os
import struct
import sys

HERE = os.path.dirname(__file__)
APP = os.path.abspath(os.path.join(HERE, "..", "..", "ac-app", "lapboard"))
sys.path.insert(0, APP)

import lapboard_core as core  # noqa: E402


def test_python33_syntax():
    for name in ("lapboard.py", "lapboard_core.py"):
        src = open(os.path.join(APP, name), encoding="utf-8").read()
        tree = ast.parse(src)
        for node in ast.walk(tree):
            assert not isinstance(node, ast.JoinedStr), f"{name}: f-string at line {node.lineno}"
            assert not isinstance(node, ast.NamedExpr), f"{name}: walrus at line {node.lineno}"
            assert not isinstance(node, ast.AnnAssign), f"{name}: annotation at line {node.lineno}"
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                assert not isinstance(node, ast.AsyncFunctionDef)
                assert node.returns is None and all(a.annotation is None for a in node.args.args), f"{name}: annotations in {node.name}"


def test_frame_encoding_and_units():
    phys = {"fuel": 40.5, "coreTemp": [80, 81, 75, 76], "pressure": [28, 28, 27, 27], "tyreWear": [99, 99, 98, 98], "brakeTemp": [300] * 4,
            "heading": 1.2, "abs": 0.0, "tc": 1.0, "tyresOut": 0, "susp": [0.05] * 4, "wheelSlip": [0.1] * 4, "wheelLoad": [3000] * 4, "damage": [0, 0, 0, 0, 0]}
    st = {"pos": (1.0, 2.0, 3.0), "speed": 30.0, "gas": 0.5, "brake": 0.0, "clutch": 1.0, "steer": -12.3, "gear": 3, "rpm": 5400,
          "accG": (0.4, 0.01, -0.2), "lapCount": 2, "lapTime": 12345, "spline": 0.31, "invalid": False, "boost": 0.2}
    f = core.build_frame("sid", 7, st, phys)
    raw = core.encode(f)
    d = json.loads(raw.decode())
    assert d["m"] == "f" and d["lap"] == 2 and d["lt"] == 12345
    assert d["ch"]["gear"] == 2  # AC counts 0 = R, 1 = N, 2 = 1st; Lapboard -1 = R, 0 = N, 1 = 1st (AC 3 = 2nd)
    assert d["ch"]["tyreTempFL"] == 80 and d["ch"]["tyrePressRR"] == 27 and d["ch"]["fuel"] == 40.5
    assert d["ch"]["spline"] == 0.31 and "ers" not in d["ch"]
    assert core.build_frame("sid", 8, st, dict(phys, kers=0.754), ers=True)["ch"]["ers"] == 0.754
    assert len(raw) < 1400  # one UDP datagram, no fragmentation on loopback worries


def test_lap_tracker():
    lt = core.LapTracker()
    assert lt.update(0, False, 0, []) is None
    assert lt.update(0, True, 0, []) is None
    ev = lt.update(1, False, 90186, [50567, 39619])
    assert ev == {"m": "lap", "num": 1, "timeS": 90.186, "sectors": [50.567, 39.619], "valid": False}
    ev = lt.update(2, False, 89802, [50351, 39451])
    assert ev["valid"] is True


def test_shared_memory_offsets():
    buf = bytearray(core.PHYS_SIZE)
    struct.pack_into("<f", buf, 12, 33.5)        # fuel
    struct.pack_into("<4f", buf, 152, 1, 2, 3, 4)  # tyre core temps
    struct.pack_into("<i", buf, 244, 3)          # tyres out
    struct.pack_into("<4f", buf, 348, 5, 6, 7, 8)  # brake temps
    p = core.unpack(bytes(buf), core.PHYS)
    assert p["fuel"] == 33.5 and p["coreTemp"] == [1, 2, 3, 4] and p["tyresOut"] == 3 and p["brakeTemp"] == [5, 6, 7, 8]


def test_static_info():
    buf = bytearray(core.STATIC_SIZE)
    assert core.static_info(bytes(buf))["acVersion"] == ""  # not filled yet: the app reads it again
    buf[30:38] = "1.16".encode("utf-16-le")
    struct.pack_into("<i", buf, 400, 3)
    assert core.static_info(bytes(buf)) == {"acVersion": "1.16", "sectorCount": 3, "ers": False}
    struct.pack_into("<i", buf, 504, 1)  # hasKERS
    assert core.static_info(bytes(buf))["ers"] is True


def test_sampler():
    s = core.Sampler(20)
    n = sum(1 for _ in range(600) if s.tick(1 / 60))
    assert 199 <= n <= 201
