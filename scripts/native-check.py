"""Exercise the installed HUD in an isolated GNOME/Xephyr session.

Requires python3-pyatspi, libXtst, ImageMagick, and the isolated session's
DISPLAY, XAUTHORITY, DBUS_SESSION_BUS_ADDRESS. Refuses the real :0 desktop.
"""
import ctypes
import ctypes.util
import os
import re
import socket
from pathlib import Path
import subprocess
import time
from native_guard import ensure_isolated_session

try:
    ensure_isolated_session()
except Exception as error:
    raise SystemExit(f"Refusing native UI actions: {type(error).__name__}: {error}") from None

import pyatspi
from gi.repository import Gio, GLib

xlib = ctypes.CDLL(ctypes.util.find_library("X11"))
xtst = ctypes.CDLL(ctypes.util.find_library("Xtst"))
xlib.XOpenDisplay.restype = ctypes.c_void_p
display = xlib.XOpenDisplay(None)
if not display:
    raise SystemExit("Cannot open isolated display.")
xlib.XStringToKeysym.argtypes = [ctypes.c_char_p]
xlib.XStringToKeysym.restype = ctypes.c_ulong
xlib.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
xlib.XKeysymToKeycode.restype = ctypes.c_uint
xlib.XFlush.argtypes = [ctypes.c_void_p]
xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]


def key(name):
    code = xlib.XKeysymToKeycode(display, xlib.XStringToKeysym(name.encode()))
    xtst.XTestFakeKeyEvent(display, code, 1, 0)
    xtst.XTestFakeKeyEvent(display, code, 0, 0)
    xlib.XFlush(display)


def chord(*names):
    codes = [xlib.XKeysymToKeycode(display, xlib.XStringToKeysym(name.encode())) for name in names]
    for code in codes:
        xtst.XTestFakeKeyEvent(display, code, 1, 0)
    xlib.XFlush(display)
    time.sleep(.2)
    for code in reversed(codes):
        xtst.XTestFakeKeyEvent(display, code, 0, 0)
    xlib.XFlush(display)


def move(x, y):
    xtst.XTestFakeMotionEvent(display, -1, int(x), int(y), 0)
    xlib.XFlush(display)


def actors():
    def walk(actor, shell, depth=0):
        if depth > 40:
            return
        try:
            # GTK 4 exposes VISIBLE but not SHOWING on child widgets.
            visible = pyatspi.STATE_SHOWING if shell else pyatspi.STATE_VISIBLE
            if actor.getState().contains(visible):
                yield actor
            for child in actor:
                yield from walk(child, shell, depth + 1)
        except (LookupError, RuntimeError):
            return
    for app in pyatspi.Registry.getDesktop(0):
        yield from walk(app, app.name == "gnome-shell")


def find(name, prefix=False, role=None):
    return next((a for a in actors() if
                 (a.name.startswith(name) if prefix else a.name == name)
                 and (role is None or a.getRoleName() == role)), None)


def wait(check, description, seconds=12):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(.08)
    raise AssertionError(f"Timed out: {description}")


def pointer(actor, click=False):
    bounds = actor.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    assert bounds.width > 0 and bounds.height > 0, actor.name
    offset_x = offset_y = 0
    # Ubuntu's GTK 4 AT-SPI bridge reports window-local coordinates even for
    # SCREEN. Resolve the client origin (excluding CSD shadows) through X11.
    if actor.getApplication().name == "org.gnome.Shell.Extensions":
        frame = find("Pi Quota HUD", role="frame")
        frame_bounds = frame.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
        if frame_bounds.x == 0 and frame_bounds.y == 0:
            tree = subprocess.check_output(["xwininfo", "-root", "-tree"], text=True)
            window = re.search(r'(0x[0-9a-f]+) "Pi Quota HUD"', tree).group(1)
            geometry = subprocess.check_output(["xwininfo", "-id", window], text=True)
            extents = subprocess.check_output(["xprop", "-id", window, "_GTK_FRAME_EXTENTS"], text=True)
            left, _, top, _ = map(int, extents.split("=")[1].strip().split(","))
            offset_x = int(re.search(r"Absolute upper-left X:\s+(-?\d+)", geometry).group(1)) + left
            offset_y = int(re.search(r"Absolute upper-left Y:\s+(-?\d+)", geometry).group(1)) + top
    move(offset_x + bounds.x + bounds.width / 2, offset_y + bounds.y + bounds.height / 2)
    if click:
        time.sleep(.08)
        xtst.XTestFakeButtonEvent(display, 1, 1, 0)
        xlib.XFlush(display)
        time.sleep(.06)
        xtst.XTestFakeButtonEvent(display, 1, 0, 0)
        xlib.XFlush(display)


def screenshot(name):
    Path("artifacts").mkdir(exist_ok=True)
    time.sleep(.2)
    subprocess.run(["import", "-window", "root", f"artifacts/{name}.png"], check=True, timeout=10)

CLAUDE_TITLE = "Claude Code · Cage"


def quota_failure_notice():
    # Accept both legacy and Cage Claude safe failure categories.
    prefixes = ("CLI 未返回可用额度", "CLI 暂未返回额度", "额度查询超时",
                "CLI 额度格式不兼容", "无法启动 Claude CLI", "额度查询失败",
                "Claude /usage 暂未返回额度", "Claude /usage 额度格式不兼容",
                "Claude 没有识别 /usage 命令", "Claude 未进入可查询状态",
                "无法打开 cage-shell", "Cage 中的 Claude 额度查询失败")
    return any(a.name.startswith(prefixes) for a in actors() if a.getRoleName() == "label")


def extension_ready():
    try:
        info = Gio.bus_get_sync(Gio.BusType.SESSION, None).call_sync(
            "org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell.Extensions",
            "GetExtensionInfo", GLib.Variant("(s)", ("pi-quota-hud@local",)),
            None, Gio.DBusCallFlags.NONE, 1000, None).unpack()[0]
        return info.get("state") == 1
    except GLib.Error:
        return False
wait(extension_ready, "isolated extension service ready", seconds=50)
if find("Pi Quota HUD", role="frame"):
    pointer(find("Close", role="push button"), click=True)
    wait(lambda: not find("Pi Quota HUD", role="frame"), "close prior preferences")
key("Escape")  # Leave the isolated Shell's initial overview.
move(30, 500)
claude = wait(lambda: find("Claude ", prefix=True, role="push button"), "Claude chip")
pointer(claude)
wait(lambda: find(CLAUDE_TITLE, role="label"), "hover opens Claude panel")
wait(lambda: find("当前登录", role="label"), "real Claude account arrives", seconds=45)
wait(lambda: "已用" in find("Claude ", prefix=True, role="push button").name,
     "real Claude quota observation arrives (fresh or explicitly stale)", seconds=180)
wait(lambda: any(f" {state} " in find("Claude ", prefix=True, role="push button").name
                 for state in ("可用", "不可用", "未知")),
     "Claude availability label")
if " 未知 " in find("Claude ", prefix=True, role="push button").name:
    assert quota_failure_notice()
    assert "上次已用" in find("Claude ", prefix=True, role="push button").name
beijing_reset = re.compile(r"(?:上次)?已用 · (?:\d{2}-\d{2} )?\d{2}:\d{2} 重置（北京时间）")
wait(lambda: sum(bool(beijing_reset.fullmatch(a.name)) for a in actors() if a.getRoleName() == "label") >= 2,
     "Claude reset timestamps use Beijing time")
screenshot("native-claude")
move(30, 500)
wait(lambda: not find(CLAUDE_TITLE, role="label"), "leave closes unpinned panel")
agy = wait(lambda: find("AGY ", prefix=True, role="push button"), "AGY chip")
wait(lambda: find("Gemini 周", role="label") and find("Gemini 5h", role="label"),
     "AGY compact visual topbar windows")
assert "Weekly Limit" in agy.name and "Five Hour Limit" in agy.name  # Full accessible semantics remain.
pointer(agy)
wait(lambda: find("Antigravity · pi 账号池", role="label"), "hover opens AGY panel")
wait(lambda: find("#2 · ", prefix=True, role="label"), "real AGY active account")
screenshot("native-agy-compact")
move(30, 500)
wait(lambda: not find("Antigravity · pi 账号池", role="label"), "leave closes AGY panel")
# Keyboard focus moves into the modal menu on open. Enter must still pin it.
chord("Control_L", "Alt_L", "Tab")
time.sleep(.3)
for _ in range(8):
    key("Tab")
    time.sleep(.15)
    if find(CLAUDE_TITLE, role="label") or find("Codex · pi 账号池", role="label"):
        break
else:
    raise AssertionError("Tab did not reach a quota chip")
key("Return")
wait(lambda: find("取消固定下拉", role="push button"), "Enter after Tab pins the menu")
screenshot("native-keyboard")
key("Escape")
wait(lambda: not find("取消固定下拉", role="push button"), "Escape cancels keyboard pin")
pointer(find("Claude ", prefix=True, role="push button"), click=True)
wait(lambda: find("取消固定下拉", role="push button"), "pin original provider")
pointer(find("Codex ", prefix=True, role="push button"))
wait(lambda: find("Codex · pi 账号池", role="label"), "peek at other provider")
move(30, 500)
wait(lambda: find(CLAUDE_TITLE, role="label"), "leave restores original pinned provider")
assert find("取消固定下拉", role="push button")
screenshot("native-pin-restored")
key("Escape")
wait(lambda: not find(CLAUDE_TITLE, role="label"), "Escape dismisses restored pin")
for original, temporary in [("Claude", "Codex"), ("Codex", "Claude")]:
    pointer(find(original + " ", prefix=True, role="push button"), click=True)
    wait(lambda: find("取消固定下拉", role="push button"), "pin before Escape-under-pointer check")
    pointer(find(temporary + " ", prefix=True, role="push button"))
    title = CLAUDE_TITLE if temporary == "Claude" else "Codex · pi 账号池"
    wait(lambda: find(title, role="label"), "temporary popup before Escape")
    key("Escape")
    time.sleep(.8)
    assert not find(CLAUDE_TITLE, role="label") and not find("Codex · pi 账号池", role="label"), \
        "Esc reopened a popup under the stationary pointer"
    screenshot("native-escape-peek-" + original.lower())
    # A deliberate click still works without requiring the user to move away.
    pointer(find(temporary + " ", prefix=True, role="push button"), click=True)
    wait(lambda: find("取消固定下拉", role="push button"), "explicit click after Escape")
    key("Escape")
    move(30, 500)
    time.sleep(.3)
    pointer(find(temporary + " ", prefix=True, role="push button"))
    wait(lambda: find(title, role="label"), "fresh hover after pointer exit")
    move(30, 500)
    wait(lambda: not find(title, role="label"), "unfixed popup closes after fresh hover")
pointer(find("Codex ", prefix=True, role="push button"), click=True)
wait(lambda: find("取消固定下拉", role="push button"), "click pins Codex")
move(30, 500)
time.sleep(.5)
assert find("Codex · pi 账号池", role="label"), "pinned panel closed on leave"
wait(lambda: find("最近使用", role="label"), "real pool accounts arrive", seconds=45)
wait(lambda: any(f" {state} " in find("Codex ", prefix=True, role="push button").name
                 for state in ("可用", "不可用", "未知")),
     "Codex availability label")
wait(lambda: any(beijing_reset.fullmatch(a.name) for a in actors() if a.getRoleName() == "label"),
     "Codex reset timestamp uses Beijing time")
screenshot("native-codex")
key("Escape")
wait(lambda: not find("Codex · pi 账号池", role="label"), "Escape closes pinned panel")
pointer(find("Claude ", prefix=True, role="push button"))
wait(lambda: find("固定下拉", role="push button"), "hover reopens")
pointer(find("固定下拉", role="push button"), click=True)
wait(lambda: find("取消固定下拉", role="push button"), "pin button toggles")
time.sleep(10)  # Stay outside the backend's documented manual-refresh cooldown.
pointer(find("立即刷新额度", role="push button"), click=True)
wait(lambda: any("正在刷新" in a.name for a in actors() if a.getRoleName() == "label"), "visible refresh feedback")
wait(lambda: not any("正在刷新" in a.name for a in actors() if a.getRoleName() == "label"), "refresh finishes", seconds=45)
pointer(find("额度显示设置", role="push button"), click=True)
wait(lambda: find("芯片显示的账号", role="label"), "native preferences open", seconds=50)
extension_dir = Path(os.environ.get("HUD_EXTENSION_DIR",
                                  str(Path.home() / ".local/share/gnome-shell/extensions/pi-quota-hud@local")))
schema_dir = extension_dir / "schemas"
def setting():
    return subprocess.check_output([
        "gsettings", "--schemadir", str(schema_dir), "get",
        "org.gnome.shell.extensions.pi-quota-hud", "show-reset",
    ], text=True).strip()
original = setting()
source = Gio.SettingsSchemaSource.new_from_directory(str(schema_dir), Gio.SettingsSchemaSource.get_default(), False)
settings = Gio.Settings.new_full(source.lookup("org.gnome.shell.extensions.pi-quota-hud", False), None, None)
original_user_value = settings.get_user_value("show-reset")
try:
    pointer(find("显示重置时间", role="list item"), click=True)
    wait(lambda: setting() != original, "native setting changes")
finally:
    if original_user_value is None:
        settings.reset("show-reset")
    else:
        settings.set_value("show-reset", original_user_value)
    Gio.Settings.sync()
wait(lambda: setting() == original, "native setting restored, including unset state")
screenshot("native-settings")
pointer(find("Close", role="push button"), click=True)
wait(lambda: not find("Pi Quota HUD", role="frame"), "close preferences")
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
backend = str(Path.home() / ".local/share/gnome-shell/extensions/pi-quota-hud@local/backend/src/collector.mjs")
workers = []
for process in Path("/proc").iterdir():
    if not process.name.isdigit():
        continue
    try:
        args = process.joinpath("cmdline").read_bytes().split(b"\0")
        if len(args) > 2 and args[1].decode() == backend and b"--serve" in args:
            workers.append(process)
    except (OSError, UnicodeError):
        pass
assert len(workers) == 1, "Expected exactly one systemd collector, independent of Shell"
def extension_action(name):
    return bus.call_sync("org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell.Extensions",
                         name, GLib.Variant("(s)", ("pi-quota-hud@local",)),
                         None, Gio.DBusCallFlags.NONE, 2000, None)
extension_action("DisableExtension")
wait(lambda: not find("Codex ", prefix=True, role="push button"), "disable removes chips")
assert all(p.exists() for p in workers), "Disabling the UI must not stop the systemd collector"
with socket.socket(socket.AF_UNIX) as client:
    client.settimeout(3)
    client.connect(str(Path(os.environ["XDG_RUNTIME_DIR"]) / "pi-quota-hud/status.sock"))
    assert client.recv(1024), "Background snapshots unavailable with panel disabled"
extension_action("EnableExtension")
wait(lambda: find("Codex ", prefix=True, role="push button"), "re-enable restores chips")
wait(lambda: any("当前登录" in a.name for a in actors() if a.getRoleName() == "push button" and a.name.startswith("Claude ")),
     "re-enable reloads the real account", seconds=45)
pointer(find("Claude ", prefix=True, role="push button"))
wait(lambda: find(CLAUDE_TITLE, role="label"), "inspect re-enabled source")
if "已用" not in find("Claude ", prefix=True, role="push button").name:
    # A second immediate lookup can be throttled by the real service. The
    # lifecycle contract is a reloaded account with explicit unknown data.
    assert quota_failure_notice()
    print("Re-enabled source: real account loaded; quota temporarily unavailable and explicitly labelled.")
screenshot("native-reenabled")
key("Escape")
print("Native GNOME 42: real accounts/quotas, hover/leave, Tab/Enter pin, cross-provider pin restoration, Escape, refresh feedback, settings, panel disable/enable and independent background collection: PASS")
