import struct

from lapboard_worker.mp4fix import IDENTITY, clear_rotation, is_lapboard_csv


def box(kind, payload):
    return struct.pack(">I4s", 8 + len(payload), kind) + payload


def tkhd(matrix, version=0):
    times = b"\0" * (8 + 8 + 4 + 4 + 8) if version == 1 else b"\0" * (4 + 4 + 4 + 4 + 4)
    body = bytes([version, 0, 0, 0]) + times + b"\0" * 8 + b"\0" * 8 + struct.pack(">9i", *matrix) + struct.pack(">II", 3840 << 16, 2160 << 16)
    return box(b"tkhd", body)


def trak(handler, matrix, version=0):
    hdlr = box(b"hdlr", b"\0" * 4 + b"\0" * 4 + handler + b"\0" * 12 + b"\0")
    return box(b"trak", tkhd(matrix, version) + box(b"mdia", hdlr))


ROT90 = (0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000)


def write(tmp_path, *traks):
    p = tmp_path / "v.mp4"
    p.write_bytes(box(b"ftyp", b"isom\0\0\0\0") + box(b"mdat", b"\0" * 64) + box(b"moov", b"".join(traks)))
    return p


def read_matrix(p, version=0):
    data = p.read_bytes()
    i = data.index(b"tkhd") + 4 + (52 if version == 1 else 40) - 0
    return data[i - 0 : i + 36]


def test_clears_a_90_degree_video_track_and_leaves_audio(tmp_path):
    p = write(tmp_path, trak(b"vide", ROT90), trak(b"soun", ROT90))
    assert clear_rotation(str(p)) == 1
    data = p.read_bytes()
    assert IDENTITY in data
    assert data.count(struct.pack(">9i", *ROT90)) == 1   # the audio track is untouched
    assert clear_rotation(str(p)) == 0


def test_version_1_header(tmp_path):
    p = write(tmp_path, trak(b"vide", ROT90, version=1))
    assert clear_rotation(str(p)) == 1
    assert IDENTITY in p.read_bytes()


def test_identity_is_left_alone(tmp_path):
    p = write(tmp_path, trak(b"vide", struct.unpack(">9i", IDENTITY)))
    before = p.read_bytes()
    assert clear_rotation(str(p)) == 0
    assert p.read_bytes() == before


def test_lapboard_csv_detection(tmp_path):
    a = tmp_path / "a.csv"; a.write_text("# RaceRender Data: Lapboard 0.10.1 on Android 17 [x] (Mode: 0)\n")
    b = tmp_path / "b.csv"; b.write_text("# RaceRender Data: TrackAddict 5.0.5 on Android 17 [x] (Mode: 0)\n")
    assert is_lapboard_csv(str(a)) and not is_lapboard_csv(str(b))
