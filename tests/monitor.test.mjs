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

test('Monitor refreshes a single provider independently with per-provider refreshing state and cooldown', async () => {
  let now = 10000;
  let releaseClaude, releaseAgy;
  const claudeBarrier = new Promise(resolve => { releaseClaude = resolve; });
  const agyBarrier = new Promise(resolve => { releaseAgy = resolve; });
  const calls = { claude: 0, agy: 0 };
  const published = [];
  const monitor = createMonitor({
    claude: async () => { calls.claude++; await claudeBarrier; return provider('claude'); },
    agy: async () => { calls.agy++; await agyBarrier; return provider('agy'); },
  }, s => published.push(s), { now: () => now, minRefreshMs: 10000 });

  const claudeRun = monitor.refresh('claude');
  assert.equal(monitor.refresh('claude'), claudeRun);
  assert.equal(calls.claude, 1);
  assert.equal(calls.agy, 0);
  const started = published.at(-1);
  assert.equal(started.providers.find(p => p.id === 'claude').refreshing, true);
  assert.equal(started.providers.find(p => p.id === 'agy').refreshing, false);

  const agyRun = monitor.refresh('agy');
  assert.equal(calls.agy, 1);
  releaseClaude();
  await claudeRun;
  const afterClaude = published.at(-1);
  assert.equal(afterClaude.providers.find(p => p.id === 'claude').refreshing, false);
  assert.equal(afterClaude.providers.find(p => p.id === 'agy').refreshing, true);
  assert.equal(afterClaude.refreshing, true);

  await monitor.refresh('claude');
  assert.equal(calls.claude, 1);
  await monitor.refresh('unknown');
  assert.equal(calls.claude, 1);
  assert.equal(calls.agy, 1);

  releaseAgy();
  await agyRun;
  assert.equal(published.at(-1).providers.find(p => p.id === 'agy').refreshing, false);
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

test('Slow provider does not block other providers on subsequent full refreshes', async () => {
  let now = 10000, releaseCodex, codexCalls = 0, claudeCalls = 0;
  const barrier = new Promise(resolve => { releaseCodex = resolve; });
  const published = [];
  const monitor = createMonitor({
    codex: async () => { codexCalls++; await barrier; return provider('codex'); },
    claude: async () => { claudeCalls++; return provider('claude', [], `run-${claudeCalls}`); },
  }, s => published.push(s), { now: () => now, minRefreshMs: 10000, readerTimeoutMs: 60000 });

  const first = monitor.refresh();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(codexCalls, 1);
  assert.equal(claudeCalls, 1);

  now += 15000;
  const second = monitor.refresh();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(codexCalls, 1);
  assert.equal(claudeCalls, 2);
  assert.ok(published.some(s => s.providers[1].message === 'run-2'));

  releaseCodex();
  await Promise.all([first, second]);
  assert.equal(published.at(-1).refreshing, false);
  monitor.stop();
});

test('Hung reader that ignores abort times out, clears refreshing, and recovers on next refresh', async () => {
  let calls = 0, firstSignal;
  const published = [];
  const monitor = createMonitor({
    codex: async signal => {
      calls++;
      if (calls === 1) {
        firstSignal = signal;
        return new Promise(() => {});
      }
      return provider('codex', [], 'recovered');
    },
  }, s => published.push(s), { minRefreshMs: 0, readerTimeoutMs: 40 });

  await monitor.refresh('codex');
  assert.equal(firstSignal.aborted, true);
  assert.equal(published.at(-1).providers[0].refreshing, false);
  assert.equal(published.at(-1).refreshing, false);
  assert.match(published.at(-1).providers[0].message, /超时/);

  await monitor.refresh('codex');
  assert.equal(calls, 2);
  assert.equal(published.at(-1).providers[0].message, 'recovered');
  assert.equal(published.at(-1).refreshing, false);
  monitor.stop();
});
