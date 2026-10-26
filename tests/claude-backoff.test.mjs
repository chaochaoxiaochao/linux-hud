import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClaudeReader } from '../src/claude.mjs';
import { createMonitor } from '../src/monitor.mjs';
import { provider } from '../src/model.mjs';

const LOGIN = { loggedIn: true, authMethod: 'claude.ai', email: 'test@example.com', orgId: 'org', subscriptionType: 'pro' };
const USAGE = { rate_limits_available: true, rate_limits: { five_hour: { utilization: 25 } } };
const BASE = 300_000;
function fixture() {
  const f = { now: 1_000_000, login: LOGIN, usage: USAGE, calls: 0, authCalls: 0 };
  f.read = createClaudeReader({ env: {}, now: () => f.now, run: async (args, options) => {
    if (options.signal?.aborted) throw options.signal.reason;
    if (args[0] === 'auth') { f.authCalls++; return f.login; }
    f.calls++;
    if (f.usage instanceof Error) throw f.usage;
    return f.usage;
  } });
  return f;
}

test('Claude failed quota lookup retains same-account stale data and suppresses retries until due', async () => {
  const f = fixture();
  const first = (await f.read()).accounts[0];
  f.usage = { rate_limits_available: true, rate_limits: null };
  const failed = (await f.read()).accounts[0];
  assert.equal(failed.status, 'stale');
  assert.equal(failed.observedAt, first.observedAt);
  assert.deepEqual(failed.windows, first.windows);
  assert.equal(failed.queryError, 'quota_unavailable');
  assert.equal(failed.retryAt, f.now + BASE);
  assert.doesNotMatch(failed.notice, /限流|429/); // Missing data alone does not prove HTTP 429.
  f.now += BASE - 1;
  for (let i = 0; i < 3; i++) assert.equal((await f.read()).accounts[0].retryAt, failed.retryAt);
  assert.equal(f.calls, 2);
  f.now++;
  await f.read();
  assert.equal(f.calls, 3);
});

test('Claude backoff doubles to 30 minutes, and success restores the normal reader', async () => {
  const f = fixture();
  f.usage = new Error('private upstream response');
  for (const delay of [BASE, BASE * 2, BASE * 4, BASE * 6, BASE * 6]) {
    const result = await f.read(), account = result.accounts[0];
    assert.equal(account.retryAt, f.now + delay);
    assert.equal(account.status, 'unavailable');
    assert.doesNotMatch(JSON.stringify(result), /private upstream response/);
    f.now = account.retryAt;
  }
  f.usage = USAGE;
  const result = (await f.read()).accounts[0];
  assert.equal(result.status, 'live');
  assert.equal(result.retryAt, null);
  assert.equal(result.queryError, '');
  f.usage = new Error('cli_timeout');
  const failed = (await f.read()).accounts[0];
  assert.equal(failed.retryAt, f.now + BASE);
  assert.equal(failed.queryError, 'timeout');
});

test('Claude checks login during cooldown; another account does not borrow quota or cooldown', async () => {
  const f = fixture();
  await f.read();
  f.usage = new Error('usage_failed');
  const a = (await f.read()).accounts[0];
  f.login = { ...LOGIN, email: 'other@example.com' };
  const b = (await f.read()).accounts[0];
  assert.notEqual(b.id, a.id);
  assert.equal(b.status, 'unavailable');
  assert.deepEqual(b.windows, []);
  assert.equal(f.calls, 3);
  f.login = LOGIN;
  f.usage = USAGE;
  assert.equal((await f.read()).accounts[0].status, 'live');
  assert.equal(f.calls, 4);
});

test('Claude cancellation during a lookup is not counted as a retry failure', async () => {
  let now = 1000, calls = 0;
  const controller = new AbortController();
  const read = createClaudeReader({ env: {}, now: () => now, run: async args => {
    if (args[0] === 'auth') return LOGIN;
    calls++;
    if (calls === 1) { controller.abort(new Error('cancelled')); throw controller.signal.reason; }
    return USAGE;
  } });
  await assert.rejects(read(controller.signal), /cancelled/);
  now++;
  assert.equal((await read()).accounts[0].status, 'live');
  assert.equal(calls, 2);
});

test('Claude cooldown does not stop Codex or change quota facts into a live zero', async () => {
  const f = fixture();
  f.usage = { rate_limits_available: true, rate_limits: null };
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

test('Claude discards pending failure and cooldown when login changes during the query', async () => {
  let login = LOGIN, calls = 0, switchDuringQuery = true, now = 1000;
  const read = createClaudeReader({ env: {}, now: () => now, run: async args => {
    if (args[0] === 'auth') return login;
    calls++;
    if (switchDuringQuery) {
      login = { ...LOGIN, orgId: 'new-org' };
      return { rate_limits_available: true, rate_limits: null };
    }
    return USAGE;
  } });
  const result = await read();
  assert.deepEqual(result.accounts, []);
  assert.match(result.message, /登录已变化/);
  switchDuringQuery = false;
  now++;
  assert.equal((await read()).accounts[0].status, 'live');
  assert.equal(calls, 2);
});

test('Claude cancellation during cooldown does not clear the retry deadline', async () => {
  const f = fixture();
  f.usage = new Error('cli_timeout');
  const failed = (await f.read()).accounts[0];
  const controller = new AbortController();
  controller.abort(new Error('cancelled'));
  await assert.rejects(f.read(controller.signal), /cancelled/);
  assert.equal((await f.read()).accounts[0].retryAt, failed.retryAt);
  assert.equal(f.calls, 1);
});
