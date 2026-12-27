"""`capture_target = auto` records the monitor the game is on, not just the first one."""
import pytest

from lapboard_sim.capture import monitor
from lapboard_sim.capture.ffmpeg import DDAGrab, X11Grab
from lapboard_sim.capture.gsr import GSR
from lapboard_sim.config import Settings

XRANDR = """Monitors: 3
 0: +*DP-2 1920/600x1080/340+1080+0  DP-2
 1: +HDMI-A-1 2560/700x1440/400+3000+0  HDMI-A-1
 2: +DP-3 1080/340x1920/600+0+0  DP-3
"""
TREE = """
xwininfo: Window id: 0x52b (the root window) (has no name)

  Root window id: 0x52b (the root window) (has no name)
     4 children:
     0x3c00003 "Assetto Corsa Launcher": ("steam_app_244210" "steam_app_244210")  1280x720+1100+20  +1100+20
        1 child:
        0x3c00004 (has no name): ()  1x1+-1+-1  +1099+19
     0x3a00001 "Assetto Corsa": ("steam_app_244210" "steam_app_244210")  {geo}
     0x2a00001 "Firefox: "Assetto Corsa" tips": ("Navigator" "firefox")  1920x1080+1080+0  +1080+0
"""
ON_HDMI = TREE.format(geo="2560x1440+3000+0  +3000+0")


@pytest.fixture
def x11(monkeypatch):
    def use(tree, xrandr=XRANDR):
        monkeypatch.setattr(monitor, "_out", lambda cmd: xrandr if cmd[0] == "xrandr" else tree)
        monkeypatch.setenv("DISPLAY", ":0")
        monkeypatch.setattr(GSR, "monitors", lambda self: ["DP-2", "HDMI-A-1", "DP-3"])
    return use


def test_parse_monitors():
    ms = monitor.parse_monitors(XRANDR)
    assert [(m.name, m.x, m.y, m.w, m.h, m.primary) for m in ms] == [
        ("DP-2", 1080, 0, 1920, 1080, True), ("HDMI-A-1", 3000, 0, 2560, 1440, False), ("DP-3", 0, 0, 1080, 1920, False)]


def test_game_window_beats_launcher_and_other_apps():
    assert monitor.parse_game_window(ON_HDMI) == (3000, 0, 2560, 1440)
    # a small windowed game still beats its larger launcher; a window can hang off the left edge
    assert monitor.parse_game_window(TREE.format(geo="800x600+-20+5  +-20+5")) == (-20, 5, 800, 600)
    assert monitor.parse_game_window("") is None


def test_monitor_showing_most_of_the_window():
    ms = monitor.parse_monitors(XRANDR)
    assert monitor.monitor_of((2900, 100, 1000, 700), ms).name == "HDMI-A-1"
    assert monitor.monitor_of((9000, 0, 100, 100), ms) is None


def test_gsr_records_the_games_monitor(x11):
    x11(ON_HDMI)
    assert GSR(Settings(), lambda _l: None).target() == "HDMI-A-1"
    assert GSR(Settings(capture_target="DP-3"), lambda _l: None).target() == "DP-3"


def test_gsr_falls_back_to_primary_then_first(x11):
    log = []
    x11("", XRANDR.replace("+*DP-2", "+DP-2").replace("+DP-3", "+*DP-3"))
    assert GSR(Settings(), log.append).target() == "DP-3"
    assert "couldn't tell" in log[0]
    x11("", "")  # no X tools
    assert GSR(Settings(), log.append).target() == "DP-2"


def test_x11grab_records_one_monitor_not_the_whole_desktop(x11):
    x11(ON_HDMI)
    a = X11Grab(Settings(), lambda _l: None).input_args()
    assert a[a.index("-video_size") + 1] == "2560x1440" and a[a.index("-i") + 1] == ":0+3000,0"
    a = X11Grab(Settings(capture_target="DP-3"), lambda _l: None).input_args()
    assert a[a.index("-i") + 1] == ":0+0,0"
    x11("", "")
    a = X11Grab(Settings(), lambda _l: None).input_args()
    assert "-video_size" not in a and a[a.index("-i") + 1] == ":0"


@pytest.mark.parametrize("target,game,want", [
    ("auto", ("\\\\.\\DISPLAY2", True), 0),   # DXGI's order isn't the display numbers' order
    ("auto", ("\\\\.\\DISPLAY1", False), 1),
    ("auto", ("\\\\.\\DISPLAY9", True), 0),   # on another adapter: the first output, and says so
    ("display1", None, 1),
    ("1", None, 1),
])
def test_ddagrab_output(monkeypatch, target, game, want):
    log = []
    monkeypatch.setattr(monitor, "dxgi_outputs", lambda: ["\\\\.\\DISPLAY2", "\\\\.\\DISPLAY1"])
    monkeypatch.setattr(monitor, "win_game_device", lambda: game)
    monkeypatch.setattr(DDAGrab, "pick_encoder", lambda self: "libx264")
    args = DDAGrab(Settings(capture_target=target), log.append).input_args()
    assert f"ddagrab={want}:" in args[-1]
    assert ("isn't on the first graphics adapter" in "".join(log)) == (bool(game) and game[0].endswith("9"))
