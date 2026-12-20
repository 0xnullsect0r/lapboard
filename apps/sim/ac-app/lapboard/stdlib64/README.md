`_socket.pyd` and `select.pyd` from the official CPython 3.3.5 x64 Windows installer
(python.org/ftp/python/3.3.5/python-3.3.5.amd64.msi, extracted with msiextract), unchanged.
Assetto Corsa's embedded Python 3.3 has `socket.py` but not the `_socket` extension, so the Lapboard
app adds this folder to `sys.path` to send telemetry over UDP to 127.0.0.1. PSF licence: PYTHON-LICENSE.txt.

sha256
6491bfb5913fa9379ae7f21f86712591a35a03281d118cc8c5b2a7e5d72e8e89  _socket.pyd
361e3ec03c52f959835bad9c7313d33fdcc2813ae3ce958a7e22ccf15d3f279c  select.pyd
