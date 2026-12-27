"""The little COM that capture needs on Windows, through ctypes (monitor.py, winaudio.py)."""
import ctypes
import uuid
from ctypes import wintypes as wt

OUT_PTR = ctypes.POINTER(ctypes.c_void_p)


class GUID(ctypes.Structure):
    _fields_ = [("a", wt.DWORD), ("b", wt.WORD), ("c", wt.WORD), ("d", ctypes.c_ubyte * 8)]


def guid(s: str) -> GUID:
    return GUID.from_buffer_copy(uuid.UUID(s).bytes_le)


def method(obj, slot, *argtypes):
    """A COM method by its place in the object's vtable; returns the HRESULT."""
    vtbl = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    fn = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *argtypes)(vtbl[slot])
    return lambda *args: fn(obj, *args)


def release(obj) -> None:
    if obj:
        method(obj, 2)()


def check(hr: int, what: str) -> None:
    if hr < 0:
        raise OSError(f"{what} failed (0x{hr & 0xFFFFFFFF:08x})")
