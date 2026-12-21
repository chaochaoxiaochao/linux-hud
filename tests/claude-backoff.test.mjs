import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClaudeReader } from '../src/claude.mjs';
import { createMonitor } from '../src/monitor.mjs';
import { provider } from '../src/model.mjs';

const ACCOUNT_A = 'a'.repeat(64);
const ACCOUNT_B = 'b'.repeat(64);
const LIVE = (account = ACCOUNT_A, usedPercent = 25) => ({
  account, plan: 'pro',
  windows: [{ id: 'five_hour', usedPercent, resetsAt: null }],
});
const BASE = 300_000;

function fixture(initial = LIVE()) {
  const f = { now: 1_000_000, response: initial, calls: 0 };
  f.read = createClaudeReader({ env: {}, now: () => f.now, run: async ({ signal }) => {
    signal?.throwIfAborted();
    f.calls++;
    if (f.response instanceof Error) throw f.response;
    return f.response;
  } });
  return f;
}

test('Claude failed quota lookup retains same-account stale data and suppresses retries until due', async () => {
  const f = fixture();
  const first = (await f.read()).accounts[0];
  f.response = { error: 'usage_missing', account: ACCOUNT_A, plan: 'pro' };
  const failed = (await f.read()).accounts[0];
  assert.equal(failed.status, 'stale');
  assert.equal(failed.observedAt, first.observedAt);
  assert.deepEqual(failed.windows, first.windows);
  assert.equal(failed.queryError, 'usage_missing');
  assert.equal(failed.retryAt, f.now + BASE);
  assert.doesNotMatch(failed.notice, /限流|429/);
  f.now += BASE - 1;
  for (let i = 0; i < 3; i++) assert.equal((await f.read()).accounts[0].retryAt, failed.retryAt);
  assert.equal(f.calls, 2);
  f.now++;
  await f.read();
  assert.equal(f.calls, 3);
});

test('Claude backoff doubles to 30 minutes, and success restores the normal reader', async () => {
  const f = fixture({ error: 'usage_missing', account: ACCOUNT_A, plan: 'pro' });
  for (const delay of [BASE, BASE * 2, BASE * 4, BASE * 6, BASE * 6]) {
    const account = (await f.read()).accounts[0];
    assert.equal(account.retryAt, f.now + delay);
    assert.equal(account.status, 'unavailable');
    f.now = account.retryAt;
  }
  f.response = LIVE();
  const live = (await f.read()).accounts[0];
  assert.equal(live.status, 'live');
  assert.equal(live.retryAt, null);
  assert.equal(live.queryError, '');
  f.response = { error: 'command_unavailable', account: ACCOUNT_A, plan: 'pro' };
  const failed = (await f.read()).accounts[0];
  assert.equal(failed.retryAt, f.now + BASE);
  assert.equal(failed.queryError, 'command_unavailable');
});

test('Claude never lends previous quota or backoff to another account or unconfirmed identity', async () => {
  const f = fixture();
  const a = (await f.read()).accounts[0];
  f.response = { error: 'usage_missing', account: ACCOUNT_A, plan: 'pro' };
  f.now = (await f.read()).accounts[0].retryAt;
  f.response = { error: 'usage_missing', account: ACCOUNT_B, plan: 'max' };
  const b = (await f.read()).accounts[0];
  assert.notEqual(b.id, a.id);
  assert.equal(b.status, 'unavailable');
  assert.deepEqual(b.windows, []);
  assert.equal(b.retryAt, f.now + BASE);
  f.now = b.retryAt;
  f.response = LIVE(ACCOUNT_B);
  assert.equal((await f.read()).accounts[0].status, 'live');
  for (const response of [
    { error: 'cage_unavailable' },
    { error: 'not_subscription', account: ACCOUNT_B },
    new Error('private upstream response'),
  ]) {
    f.response = response;
    const failed = await f.read();
    assert.deepEqual(failed.accounts, []);
    assert.match(failed.message, /最早 \d{2}:\d{2} 自动重试/);
    assert.doesNotMatch(JSON.stringify(failed), /private upstream response/);
    f.now += BASE * 6;
  }
});

test('Claude rejects malformed windows and never coerces invalid data to live zero', async () => {
  for (const response of [
    { account: ACCOUNT_A, plan: 'pro', windows: [] },
    { account: ACCOUNT_A, plan: 'pro', windows: [{ id: 'five_hour', usedPercent: -1, resetsAt: null }] },
    { account: ACCOUNT_A, plan: 'pro', windows: [{ id: 'five_hour', usedPercent: 101, resetsAt: null }] },
    { account: ACCOUNT_A, plan: 'pro', windows: [{ id: 'unknown', usedPercent: 0, resetsAt: null }] },
    { account: '', plan: 'pro', windows: [{ id: 'five_hour', usedPercent: 0, resetsAt: null }] },
  ]) {
    const result = await fixture(response).read();
    assert.equal(result.accounts.some(a => a.status === 'live'), false);
    assert.deepEqual(result.accounts.flatMap(a => a.windows), []);
  }
});

test('Claude cancellation does not count as a failure or clear an active cooldown', async () => {
  const f = fixture();
  const controller = new AbortController();
  f.read = createClaudeReader({ env: {}, now: () => f.now, run: async ({ signal }) => {
    f.calls++;
    if (f.calls === 1) { controller.abort(new Error('cancelled')); throw signal.reason; }
    return f.response;
  } });
  await assert.rejects(f.read(controller.signal), /cancelled/);
  assert.equal((await f.read()).accounts[0].status, 'live');
  f.response = { error: 'usage_missing', account: ACCOUNT_A, plan: 'pro' };
  const failed = (await f.read()).accounts[0];
  const aborted = new AbortController();
  aborted.abort(new Error('cancelled'));
  await assert.rejects(f.read(aborted.signal), /cancelled/);
  assert.equal((await f.read()).accounts[0].retryAt, failed.retryAt);
  assert.equal(f.calls, 3);
});

test('Claude cooldown does not stop Codex or turn missing quota into a live zero', async () => {
  const f = fixture({ error: 'usage_missing', account: ACCOUNT_A, plan: 'pro' });
  let codexCalls = 0, latest;
  const monitor = createMonitor({
    claude: f.read,
    codex: async () => { codexCalls++; return provider('codex'); },
  }, s => { latest = s; }, { now: () => f.now, minRefreshMs: 0 });
  try {
    await monitor.refresh();
    f.now += 120_000;
    await monitor.refresh();
    assert.equal(f.calls, 1);
    assert.equal(codexCalls, 2);
    const a = latest.providers.find(p => p.id === 'claude').accounts[0];
    assert.equal(a.status, 'unavailable');
    assert.deepEqual(a.windows, []);
  } finally { monitor.stop(); }
});
