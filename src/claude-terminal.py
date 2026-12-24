"""Read the Cage-selected Claude Code /usage screen. Never emit the terminal stream."""
import errno
import fcntl
import json
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

try:
    import pyte
except ImportError:
    print('{"error":"terminal_missing"}')
    sys.exit(0)

COLS, ROWS = 120, 120
SHELL = "set +m; command -v cage-shell >/dev/null && cage-shell"
LAUNCH = r'''printf '\nHUD-CAGE-ACCOUNT %s\n' "$(if [ -n "${CAGE_CLAUDE_ACCOUNT_ID:-}" ]; then printf '%s' "$CAGE_CLAUDE_ACCOUNT_ID" | sha256sum; fi)"; [ -n "${CAGE_CLAUDE_ACCOUNT_ID:-}" ] && exec claude --strict-mcp-config --mcp-config '{"mcpServers":{}}' --settings '{"disableAllHooks":true}'; exit'''
ACCOUNT = re.compile(rb'(?:\r?\n)HUD-CAGE-ACCOUNT (?:(?P<id>[a-f0-9]{64})  -)?\r?\n')
TITLE = re.compile(r'\bClaude Code v\d+(?:\.\d+)+\b')
PLAN = re.compile(r'\bClaude (Pro|Max|Team|Enterprise|Free)\b')
COMMAND = '❯ /usage Show session cost, plan usage, and activity stats'
SESSION = re.compile(r'Current session(?:\s*·.*)?')
WEEKLY_ALL = re.compile(r'Current week \(all models\)(?:\s*·.*)?')
WEEKLY = re.compile(r'Current week \((Opus|Sonnet|Haiku|Fable)(?: only)?\)(?:\s*·.*)?')
MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()
RESET = re.compile(r'Resets (?:(\w{3}) (\d{1,2}), )?(\d{1,2})(?::(\d{2}))?(am|pm) \(([A-Za-z_+0-9/-]+)\)(?: · .*)?')


class Unavailable(Exception):
    pass


def reset_timestamp(line, window_id, now):
    match = RESET.fullmatch(line)
    if not match:
        return None
    month, day, hour, minute, meridiem, name = match.groups()
    hour, minute = int(hour), int(minute or 0)
    if not 1 <= hour <= 12 or minute >= 60 or (month and month not in MONTHS):
        return None
    try:
        zone = ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return None
    local = datetime.fromtimestamp(now / 1000, zone)
    hours = 5 if window_id == 'five_hour' else 7 * 24
    candidates = set()
    for offset in range(2):
        try:
            if month:
                date = datetime(local.year + offset, MONTHS.index(month) + 1, int(day), tzinfo=zone)
            else:
                date = local + timedelta(days=offset)
            date = date.replace(hour=hour % 12 + (12 if meridiem == 'pm' else 0), minute=minute, second=0, microsecond=0)
        except ValueError:
            continue
        for fold in (0, 1):
            timestamp = int(date.replace(fold=fold).timestamp() * 1000)
            if (now - 60_000 <= timestamp <= now + hours * 3_600_000 + 60_000
                    and datetime.fromtimestamp(timestamp / 1000, zone).replace(tzinfo=None) == date.replace(tzinfo=None)):
                candidates.add(timestamp)
    return next(iter(candidates)) if len(candidates) == 1 else None


def window_id_for(line):
    if SESSION.fullmatch(line):
        return 'five_hour'
    if WEEKLY_ALL.fullmatch(line):
        return 'seven_day'
    if (family := WEEKLY.fullmatch(line)):
        return 'weekly_' + family[1].lower()
    return None


def parse_windows(lines, now):
    windows = {}
    for i, line in enumerate(lines[:-2]):
        window_id = window_id_for(line)
        if not window_id:
            continue
        used = re.search(r'(?<!\S)(\d{1,3}(?:\.\d+)?)% used$', lines[i + 1])
        if not used or float(used[1]) > 100 or window_id in windows:
            raise Unavailable('invalid_usage')
        windows[window_id] = {
            'id': window_id, 'usedPercent': float(used[1]),
            'resetsAt': reset_timestamp(lines[i + 2], window_id, now),
        }
    if not windows:
        raise Unavailable('usage_missing')
    return list(windows.values())


class Terminal:
    def __init__(self, fd):
        self.fd = fd
        self.screen = pyte.Screen(COLS, ROWS)
        self.stream = pyte.ByteStream(self.screen)
        self.bytes = 0
        self.tail = b''
        self.bracketed_paste = False
        self.account = None
        self.plan = ''
        self.stage = 'cage_unavailable'

    def send(self, keys):
        os.write(self.fd, keys)

    def update(self, chunk):
        self.bytes += len(chunk)
        if self.bytes > 1024 * 1024:
            raise Unavailable('terminal_size')
        raw = self.tail + chunk
        for match in re.finditer(rb'\x1b\[\?2004([hl])', raw):
            self.bracketed_paste = match[1] == b'h'
        if (match := ACCOUNT.search(raw)):
            if not match['id']:
                raise Unavailable('identity_missing')
            self.account = match['id'].decode('ascii')
        self.tail = raw[-128:]
        self.stream.feed(chunk)

    def read_usage(self, deadline, now):
        frame_at = None
        prev_lines = None
        while (remaining := deadline - time.monotonic()) > 0:
            wait = min(remaining, max(0, frame_at - time.monotonic())) if frame_at else remaining
            if not select.select([self.fd], [], [], wait)[0]:
                if frame_at and time.monotonic() >= frame_at:
                    return parse_windows(lines, now)
                break
            try:
                chunk = os.read(self.fd, 16384)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                chunk = b''
            if not chunk:
                raise Unavailable(self.stage)
            self.update(chunk)
            lines = [' '.join(line.split()) for line in self.screen.display]
            cursor = self.screen.cursor
            prompt = lines[cursor.y]
            if self.stage == 'cage_unavailable':
                if self.bracketed_paste and prompt.endswith('%'):
                    self.send(LAUNCH.encode('ascii') + b'\r')
                    self.stage = 'claude_unavailable'
            elif self.stage == 'claude_unavailable':
                if (self.account and cursor.x == 2 and (prompt == '❯' or prompt.startswith('❯ Try '))
                        and any(TITLE.search(line) for line in lines)):
                    self.plan = next((m[1].lower() for line in lines if (m := PLAN.search(line))), '')
                    if not self.plan:
                        raise Unavailable('not_subscription')
                    self.send(b'/usage')
                    self.stage = 'command_unavailable'
            elif self.stage == 'command_unavailable':
                if cursor.x == 8 and prompt == '❯ /usage' and COMMAND in lines:
                    self.send(b'\r')
                    self.stage = 'usage_missing'
            elif self.stage == 'usage_missing':
                # Ink can render the footer and the usage rows in separate writes.
                dialog = any(re.search(r'\bStatus\b.*\bUsage\b.*\bStats\b', line) for line in lines)
                footer = any('esc to close' in line.lower() for line in lines) or lines[-1].endswith('↓')
                ready = dialog and footer and any(window_id_for(line) for line in lines)
                if ready:
                    if frame_at is None or lines != prev_lines:
                        frame_at = time.monotonic() + 0.3
                else:
                    frame_at = None
            prev_lines = lines
        raise Unavailable(self.stage)


def cancelled(_signum, _frame):
    raise Unavailable('cancelled')


def probe(timeout, now):
    signal.signal(signal.SIGTERM, cancelled)
    blocked = {signal.SIGTERM}
    signal.pthread_sigmask(signal.SIG_BLOCK, blocked)
    pid, fd = pty.fork()
    if not pid:
        try:
            signal.signal(signal.SIGTERM, signal.SIG_DFL)
            signal.pthread_sigmask(signal.SIG_UNBLOCK, blocked)
            fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', ROWS, COLS, 0, 0))
            env = dict(os.environ, TERM='xterm-256color', HISTFILE='/dev/null')
            os.execve('/bin/bash', ['/bin/bash', '-ic', SHELL], env)
        finally:
            os._exit(127)
    terminal = None
    try:
        signal.pthread_sigmask(signal.SIG_UNBLOCK, blocked)
        terminal = Terminal(fd)
        windows = terminal.read_usage(time.monotonic() + timeout, now)
        return {'account': terminal.account, 'plan': terminal.plan, 'windows': windows}
    except Unavailable as error:
        result = {'error': str(error)}
        if terminal and terminal.account:
            result['account'] = terminal.account
            if terminal.plan:
                result['plan'] = terminal.plan
        return result
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        os.close(fd)
        # Closing the master hangs up the attached Cage terminal. Also stop the
        # outer Bash's own group (job control is disabled) and reap Bash.
        try:
            os.killpg(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.waitpid(pid, 0)


if __name__ == '__main__':
    try:
        result = probe(int(sys.argv[1]) / 1000, int(sys.argv[2]))
    except (OSError, ValueError):
        result = {'error': 'terminal_failed'}
    print(json.dumps(result))
