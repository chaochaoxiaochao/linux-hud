"""Pure synthetic checks: no GI import, bus connection or desktop input."""
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from native_guard import validate_request, validate_owner, validate_accessibility

env = {
    "HUD_NATIVE_TEST": "1", "DISPLAY": ":99", "XDG_CONFIG_HOME": "/synthetic/isolated",
    "DBUS_SESSION_BUS_ADDRESS": "unix:path=/synthetic/private-bus",
}

def rejected(operation):
    try:
        operation()
    except ValueError:
        return
    raise AssertionError("Unsafe context was accepted")

validate_request(env)
validate_owner(env, {"DISPLAY": ":99", "XDG_CONFIG_HOME": "/synthetic/isolated"}, "Shell")
validate_accessibility(env, "unix:path=/synthetic/a11y")
rejected(lambda: validate_request({**env, "DBUS_SESSION_BUS_ADDRESS": ""}))
rejected(lambda: validate_request({**env, "DISPLAY": ":0"}))
rejected(lambda: validate_request({**env, "XDG_CONFIG_HOME": str(Path.home() / ".config")}))
rejected(lambda: validate_owner(env, {"DISPLAY": ":0", "XDG_CONFIG_HOME": "/synthetic/isolated"}, "Shell"))
rejected(lambda: validate_owner(env, {"DISPLAY": ":99", "XDG_CONFIG_HOME": "/synthetic/main"}, "AT-SPI"))
rejected(lambda: validate_owner(env, {}, "dconf", require_display=False))
rejected(lambda: validate_accessibility({**env, "AT_SPI_BUS_ADDRESS": "unix:path=/main/a11y"}, "unix:path=/synthetic/a11y"))
