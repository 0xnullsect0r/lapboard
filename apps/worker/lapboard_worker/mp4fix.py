"""Clear a wrong portrait rotation tag from an MP4's video track, in place (lossless, instant).

Lapboard builds before 0.11 recorded the landscape video with CameraX in a service that had no
display, so every file was tagged as rotated 90°: players then showed the landscape video
sideways. The pixels are fine; only the track header's display matrix is wrong. Lapboard only
records in landscape, so for its videos a 90/270 matrix is always wrong and identity is right.
"""
import struct

IDENTITY = struct.pack(">9i", 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)


def _boxes(f, start, end):
    pos = start
    while pos + 8 <= end:
        f.seek(pos)
        size, kind = struct.unpack(">I4s", f.read(8))
        hdr = 8
        if size == 1:
            size = struct.unpack(">Q", f.read(8))[0]
            hdr = 16
        elif size == 0:
            size = end - pos
        if size < hdr:
            return
        yield kind, pos, hdr, size
        pos += size


def _child(f, start, end, want):
    for kind, pos, hdr, size in _boxes(f, start, end):
        if kind == want:
            return pos, hdr, size
    return None


def clear_rotation(path):
    """Returns the number of video tracks whose 90/270 rotation was cleared (0 if none)."""
    fixed = 0
    with open(path, "r+b") as f:
        f.seek(0, 2)
        total = f.tell()
        moov = _child(f, 0, total, b"moov")
        if not moov:
            return 0
        mpos, mhdr, msize = moov
        for kind, tpos, thdr, tsize in _boxes(f, mpos + mhdr, mpos + msize):
            if kind != b"trak":
                continue
            mdia = _child(f, tpos + thdr, tpos + tsize, b"mdia")
            if not mdia:
                continue
            hdlr = _child(f, mdia[0] + mdia[1], mdia[0] + mdia[2], b"hdlr")
            if not hdlr:
                continue
            f.seek(hdlr[0] + hdlr[1] + 8)
            if f.read(4) != b"vide":
                continue
            tkhd = _child(f, tpos + thdr, tpos + tsize, b"tkhd")
            if not tkhd:
                continue
            f.seek(tkhd[0] + tkhd[1])
            version = f.read(1)[0]
            mat_off = tkhd[0] + tkhd[1] + (52 if version == 1 else 40)
            f.seek(mat_off)
            a, b, _u, c, d = struct.unpack(">5i", f.read(20))
            if a == 0 and d == 0 and b != 0 and c != 0:   # a 90° or 270° rotation
                f.seek(mat_off)
                f.write(IDENTITY)
                fixed += 1
    return fixed


def is_lapboard_csv(csv_path):
    with open(csv_path, "rb") as f:
        return f.readline().startswith(b"# RaceRender Data: Lapboard")
