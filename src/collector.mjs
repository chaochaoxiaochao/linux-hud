import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createMonitor } from './monitor.mjs';
import { spawn } from 'node:child_process';

function setting(name, fallback, min, max) {
  const value = process.env[name] === undefined ? fallback : Number(process.env[name]);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}; expected ${min}–${max}.`);
  return value;
}

const once = process.argv.includes('--once');
const demo = process.argv.includes('--demo');
const serve = process.argv.includes('--serve');
if (serve && (once || demo)) throw new Error('--serve cannot be combined with --once or --demo.');
const saved = serve ? (await import('./preferences.mjs')).servicePreferences(process.env.HUD_SCHEMA_DIR) : {};
let pollSeconds = setting('HUD_POLL_SECONDS', saved.pollSeconds ?? 120, 60, 3600);
const alertPercent = setting('HUD_ALERT_PERCENT', 90, 1, 100);
let latest, monitor, input, interval, socket, stopped = false;
const send = snapshot => {
  if (stopped) return;
  latest = snapshot;
  if (serve) {
    socket?.publish(snapshot);
    for (const alert of snapshot.alerts || []) {
      const notification = spawn('notify-send', ['--app-name=Pi Quota HUD', '--urgency=normal',
        '--expire-time=8000', alert.title, alert.body], { stdio: 'ignore' });
      notification.on('error', () => console.error('HUD: desktop notification unavailable.'));
    }
  } else if (!once) process.stdout.write(`${JSON.stringify(snapshot)}\n`);
};
function stop(exitCode) {
  if (exitCode) process.exitCode = exitCode;
  if (stopped) return;
  stopped = true;
  clearInterval(interval);
  monitor?.stop();
  input?.close();
  void socket?.close();
}
// Drain the readers' cleanup rather than abandoning detached CLI processes.
process.stdout.on('error', () => stop(1));
process.on('SIGTERM', () => stop());
process.on('SIGINT', () => stop());

if (demo) {
  const { demoSnapshot } = await import('../ui/demo.mjs');
  let enabled = true;
  monitor = {
    async refresh() { send({ ...demoSnapshot(), notificationsEnabled: enabled }); },
    setNotifications(value) { enabled = value; void this.refresh(); },
    setPollSeconds() {},
    stop() {},
  };
} else {
  const [{ createCodexReader }, { createClaudeReader }] = await Promise.all([
    import('./codex.mjs'), import('./claude.mjs'),
  ]);
  monitor = createMonitor({
    codex: createCodexReader({ agentDir: process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent') }),
    claude: createClaudeReader(),
  }, send, { pollSeconds, alertPercent,
    notifications: process.env.HUD_NOTIFICATIONS === undefined ? saved.notifications ?? true : process.env.HUD_NOTIFICATIONS !== '0' });
}

function command(line) {
  if (stopped) return;
  if (line === 'refresh') void monitor.refresh();
  else if (line === 'alerts-on') monitor.setNotifications(true);
  else if (line === 'alerts-off') monitor.setNotifications(false);
  else if (/^interval:\d{2,4}$/.test(line)) {
    const seconds = Number(line.slice(9));
    if (seconds < 60 || seconds > 3600) return;
    clearInterval(interval);
    pollSeconds = seconds;
    monitor.setPollSeconds(seconds);
    interval = setInterval(() => { void monitor.refresh(); }, seconds * 1000);
  }
}

if (serve && !stopped) {
  const { createSnapshotServer } = await import('./socket.mjs');
  socket = await createSnapshotServer(process.env.XDG_RUNTIME_DIR, command);
  if (stopped) await socket.close();
}
if (stopped) {
  monitor.stop();
} else if (once) {
  await monitor.refresh();
  if (!stopped) console.log(JSON.stringify(latest, null, 2));
  stop();
} else {
  interval = setInterval(() => { void monitor.refresh(); }, pollSeconds * 1000);
  // Fixed commands and a bounded integer only. Never paths, scripts, or credentials.
  if (!serve) {
    input = createInterface({ input: process.stdin });
    input.on('line', command);
    input.on('close', () => stop());
  }
  await monitor.refresh();
}
