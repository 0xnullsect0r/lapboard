"""Sim adapters (docs/spec/sim.md, "Adapters"). Each one turns a sim's own telemetry into the
companion's messages: {"m": "hello"|"f"|"lap"|"star"|"end", ...} with Lapboard channel names, plus
`rt` (monotonic receipt time). `ac` is Assetto Corsa (UDP from the in-game app); `replay` plays a
.lbsim back (tests, CI smoke). BeamNG (OutGauge/OutSim + a Lua mod) is planned and plugs in here."""
from .base import Adapter  # noqa: F401
