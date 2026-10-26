"""Fail closed before native test code imports AT-SPI or sends input."""
import os
from pathlib import Path


def validate_request(env):
    if (env.get("HUD_NATIVE_TEST") != "1" or env.get("DISPLAY") != ":99"
            or not env.get("DBUS_SESSION_BUS_ADDRESS")
            or not env.get("XDG_CONFIG_HOME")):
        raise ValueError("Explicit isolated display, session bus and configuration are required")
    config = Path(env["XDG_CONFIG_HOME"])
    if not config.is_absolute() or config.resolve() == (Path.home() / ".config").resolve():
        raise ValueError("An isolated absolute XDG_CONFIG_HOME is required")


def validate_owner(env, owner, name, require_display=True):
    if require_display and owner.get("DISPLAY") != env["DISPLAY"]:
        raise ValueError(f"{name} belongs to a different display")
    if Path(owner.get("XDG_CONFIG_HOME", str(Path.home() / ".config"))).resolve() != Path(env["XDG_CONFIG_HOME"]).resolve():
        raise ValueError(f"{name} does not use the isolated configuration")


def validate_accessibility(env, address):
    if not address or (env.get("AT_SPI_BUS_ADDRESS") and env["AT_SPI_BUS_ADDRESS"] != address):
        raise ValueError("AT-SPI bus does not match the isolated session")


def ensure_isolated_session():
    validate_request(os.environ)
    # GI alone sends no pointer/keyboard input. pyatspi is imported only after
    # these service owners and the authoritative accessibility bus are checked.
    from gi.repository import Gio, GLib
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)

    def call(destination, path, interface, method, params=None):
        return bus.call_sync(destination, path, interface, method, params,
                             None, Gio.DBusCallFlags.NONE, 5000, None).unpack()[0]

    def owner_env(name):
        pid = call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
                   "GetConnectionUnixProcessID", GLib.Variant("(s)", (name,)))
        data = Path(f"/proc/{pid}/environ").read_bytes()
        # Never output the process environment or retain unrelated secret keys.
        fields = {}
        for item in data.split(b"\0"):
            key, separator, value = item.partition(b"=")
            if separator and key in [b"DISPLAY", b"XDG_CONFIG_HOME"]:
                fields[key.decode()] = value.decode()
        return fields

    validate_owner(os.environ, owner_env("org.gnome.Shell"), "Shell")
    address = call("org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus", "GetAddress")
    validate_owner(os.environ, owner_env("org.a11y.Bus"), "AT-SPI")
    validate_accessibility(os.environ, address)
    # The test changes display preferences. Also verify the dconf writer, whose
    # activation environment can differ from the Shell's in a misbuilt session.
    call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus",
         "StartServiceByName", GLib.Variant("(su)", ("ca.desrt.dconf", 0)))
    validate_owner(os.environ, owner_env("ca.desrt.dconf"), "dconf", require_display=False)
    os.environ["AT_SPI_BUS_ADDRESS"] = address
