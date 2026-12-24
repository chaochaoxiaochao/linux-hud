#!/usr/bin/env python3
"""Synthetic Claude UI. No auth, network, or model. Reject any other input."""
import os
import sys
import termios
import time
import tty

mode = os.environ.get('TEST_MODE', 'live')
if sys.argv[1:] != ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
                    '--settings', '{"disableAllHooks":true}'] or not os.isatty(0):
    sys.exit(2)
with open(os.environ['TEST_PID'], 'w', encoding='ascii') as f:
    f.write(str(os.getpid()))


def frame(*lines):
    sys.stdout.write('\x1b[2J\x1b[H' + '\r\n'.join(lines))
    sys.stdout.flush()


def receive(count):
    return os.read(0, count)


tty.setraw(0, termios.TCSANOW)
if mode == 'login':
    frame('Claude Code v2.1.1000', 'Select login method', '❯ Claude account')
    if receive(1):
        sys.exit(3)
    sys.exit(0)
frame('Claude Code v2.1.1000', 'Opus · Claude Pro', 'private-user@example.org', '❯\u00a0Try a prompt\x1b[2G\x1b[C')
if b''.join(receive(1) for _ in range(6)) != b'/usage':
    sys.exit(4)
if mode == 'no-command':
    frame('Claude Code v2.1.1000', '❯\u00a0/usage')
    if receive(1):
        with open(os.environ['TEST_PID'] + '.unexpected', 'w', encoding='ascii') as f:
            f.write('Unexpected submission')
    sys.exit(5)
frame('Claude Code v2.1.1000', '  ❯ /usage    Show session cost, plan usage, and activity stats', '❯\u00a0/usage')
if receive(1) != b'\r':
    sys.exit(6)
if mode == 'hang':
    while True:
        time.sleep(10)
if mode == 'oversize':
    while True:
        os.write(1, b'x' * 16384)
if mode in ('tall', 'overflow'):
    rows = os.get_terminal_size(0).lines
    dialog = [
        ' Settings  Status  Config  Usage  Stats',
        '',
        ' 2x usage and a free reset',
        ' Current session · 2x',
        ' ███████████████████   ┃ ▌  38% used',
        ' Resets 5pm (Asia/Shanghai) · 2h 13m of 5h',
        ' Current week (all models) · Up to 2x',
        ' ███████████████████████████████  62% used',
        ' Resets Dec 19, 3:30pm (Asia/Shanghai) · day 6 of 7',
        " What's contributing to your usage?",
    ]
    padding = 45 if mode == 'tall' else rows
    dialog.extend(f' {i}%  Tip line {i}' for i in range(1, padding + 1))
    dialog.extend([
        ' Usage credits',
        ' Usage credits are off · /usage-credits to turn them on',
        ' Session',
        ' Estimated cost: $0.0000',
        ' ←/→ to switch · f to fix 4 of 5 · esc to close',
    ])
    if len(dialog) > rows:
        visible = dialog[:rows]
        visible[-1] = f'{visible[-1]}   ↓'
        frame(*visible)
    else:
        frame(*dialog)
elif mode == 'promo':
    frame(' Settings  Status  Config  Usage  Stats',
          ' 2x usage and a free reset',
          ' Current session · 2x', ' ██▌ ▌ ┃  5% used',
          ' Resets 5pm (Asia/Shanghai) · 3h 43m of 5h',
          ' Current week (all models) · Up to 2x', ' ██████████ ┃  20% used',
          ' Resets Dec 19, 3:30pm (Asia/Shanghai) · day 4 of 7',
          ' Current week (Sonnet only) · 2x', ' ███    19% used', ' Resets unknown',
          ' Extra usage · 2x', ' ███    99% used', ' private token: test-secret', ' Esc to close')
else:
    frame(' Settings: Status  Usage  Stats',
          ' Current session', ' ███    0% used' if mode != 'invalid' else ' ███    101% used',
          ' Resets 5pm (Asia/Shanghai) · 2h left',
          ' Current week (all models)', ' ███    42% used', ' Resets Dec 19, 3:30pm (Asia/Shanghai)',
          ' Current week (Sonnet only)', ' ███    19% used', ' Resets unknown',
          ' Extra usage', ' ███    99% used', ' private token: test-secret', ' Esc to close')
while True:
    time.sleep(10)
