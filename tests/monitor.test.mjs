import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMonitor } from '../src/monitor.mjs';
import { provider, lowQuotaAlerts } from '../src/model.mjs';
import { demoSnapshot } from '../ui/demo.mjs';

test('Monitor coalesces overlapping refreshes and publishes independent sources', async () => {
  let release, count = 0;
  const barrier = new Promise(resolve => { release = resolve; });
  const published = [];
  const monitor = createMonitor({
    codex: async () => { count++; await barrier; return provider('codex'); },
    claude: async () => provider('claude', [], 'signed out'),
  }, s => published.push(s), { minRefreshMs: 0 });
  const first = monitor.refresh();
  assert.equal(monitor.refresh(), first);
  await Promise.resolve();
  assert.ok(published.some(s => s.providers[1].message === 'signed out' && s.refreshing));
  release();
  await first;
  assert.equal(count, 1);
  assert.equal(published.at(-1).refreshing, false);
  monitor.stop();
});

test('Monitor bounds manual refresh frequency and aborts work on stop', async () => {
  let count = 0, signal;
  const monitor = createMonitor({ codex: async s => { signal = s; count++; return provider('codex'); } },
    () => {}, { now: () => 10000 });
  await monitor.refresh();
  await monitor.refresh();
  assert.equal(count, 1);
  monitor.stop();
  assert.equal(signal.aborted, true);
  await monitor.refresh();
  assert.equal(count, 1);
});

test('Notification threshold is deduplicated by account/window/reset; stale/demo never alert', () => {
  const now = Date.now(), snapshot = demoSnapshot(now), seen = new Set();
  assert.deepEqual(lowQuotaAlerts(snapshot, seen, 90, now), []);
  snapshot.mode = 'live';
  assert.equal(lowQuotaAlerts(snapshot, seen, 90, now).length, 1);
  assert.equal(lowQuotaAlerts(snapshot, seen, 90, now).length, 0);
  snapshot.providers[0].accounts[1].windows[1].resetsAt += 10000;
  assert.equal(lowQuotaAlerts(snapshot, seen, 90, now).length, 1);
  snapshot.providers[0].accounts[1].status = 'stale';
  assert.equal(lowQuotaAlerts(snapshot, new Set(), 90, now).length, 0);
  assert.equal(lowQuotaAlerts(snapshot, new Set(), 90, now + 400000).length, 0);
});

test('Display settings update polling metadata without changing account facts', async () => {
  const values = [];
  const monitor = createMonitor({ codex: async () => provider('codex') }, s => values.push(s), { notifications: false });
  await monitor.refresh();
  assert.equal(values.at(-1).notificationsEnabled, false);
  monitor.setPollSeconds(300);
  assert.equal(values.at(-1).pollSeconds, 300);
  monitor.setNotifications(true);
  assert.equal(values.at(-1).notificationsEnabled, true);
  monitor.stop();
});
