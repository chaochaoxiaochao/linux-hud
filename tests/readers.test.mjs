import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCodexReader } from '../src/codex.mjs';
import { poolEntryKey } from '../src/pool.mjs';
import { claudeWindows, claudeEnvironment, createClaudeReader, runClaude, USAGE_ARGS } from '../src/claude.mjs';

const NOW = Date.now();
const usage = (used = 20) => ({
  plan_type: 'plus', rate_limit: { allowed: true, limit_reached: false,
    primary_window: { used_percent: used, limit_window_seconds: 18000, reset_at: (NOW + 3600_000) / 1000 },
    secondary_window: { used_percent: 65, limit_window_seconds: 604800 },
  },
});
const claudeUsage = { rate_limits_available: true, rate_limits: {
  five_hour: { utilization: 40, resets_at: new Date(NOW + 10000).toISOString() },
  seven_day: { utilization: 54 },
} };
const loggedIn = { loggedIn: true, authMethod: 'claude.ai', email: 'alice@example.com', orgId: 'org-1', subscriptionType: 'pro' };

async function fixture(t, accounts = ['a', 'b']) {
  const dir = await mkdtemp(join(tmpdir(), 'hud-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'openai-account-pool'));
  const members = accounts.map((id, i) => ({
    id, key: poolEntryKey(id), ordinal: i + 1, generation: 1, addedAt: NOW,
    email: `${id}@example.com`, plan: 'plus',
  }));
  const entries = {
    'openai-codex': {
      type: 'oauth', access: 'REFERENCE_NOT_A_TOKEN', refresh: 'REFERENCE_NOT_A_TOKEN', expires: NOW + 1e9,
      piOpenAIAccountPool: { v: 1, generation: 1, accounts: members },
    },
  };
  for (const { id, key } of members) entries[key] = {
    type: 'oauth', access: `secret-${id}`, refresh: `refresh-${id}`, accountId: id, expires: NOW + 3600_000,
  };
  const state = { schemaVersion: 1, policy: 'sticky', accounts: {}, preferredAccountId: 'a', currentAccountId: 'b' };
  const save = async () => {
    await writeFile(join(dir, 'auth.json'), JSON.stringify(entries));
    await writeFile(join(dir, 'openai-account-pool/state.json'), JSON.stringify(state));
  };
  await save();
  return { dir, entries, state, save };
}

test('Codex uses only referenced accounts; separates identity; does not mutate auth or leak credentials', async t => {
  const f = await fixture(t);
  f.entries[poolEntryKey('orphan')] = { type: 'oauth', accountId: 'orphan', access: 'secret-orphan' };
  await f.save();
  const before = await readFile(join(f.dir, 'auth.json'), 'utf8');
  const requests = [];
  const reader = createCodexReader({ agentDir: f.dir, now: () => NOW, fetch: async (url, options) => {
    assert.equal(url, 'https://chatgpt.com/backend-api/wham/usage');
    assert.equal(options.redirect, 'error');
    requests.push(options.headers);
    return Response.json(usage());
  } });
  const value = await reader();
  assert.equal(value.accounts.length, 2);
  assert.deepEqual(requests.map(r => r['ChatGPT-Account-Id']), ['a', 'b']);
  assert.deepEqual(requests.map(r => r.Authorization), ['Bearer secret-a', 'Bearer secret-b']);
  assert.notEqual(value.accounts[0].id, value.accounts[1].id);
  assert.equal(value.accounts[0].preferred, true);
  assert.equal(value.accounts[1].lastUsed, true);
  assert.equal(value.accounts[0].windows[0].label, '5 小时');
  assert.equal(value.accounts[0].windows[1].resetsAt, null);
  assert.equal(value.accounts[0].status, 'live');
  assert.doesNotMatch(JSON.stringify(value), /secret-|refresh-|REFERENCE_NOT_A_TOKEN/);
  assert.equal(await readFile(join(f.dir, 'auth.json'), 'utf8'), before);
});

test('Codex keeps failed account stale without hiding a successful sibling', async t => {
  const f = await fixture(t);
  let fail = false;
  const reader = createCodexReader({ agentDir: f.dir, now: () => NOW, fetch: async (_url, options) => {
    if (fail && options.headers['ChatGPT-Account-Id'] === 'a') throw new Error('secret-error');
    return Response.json(usage());
  } });
  await reader();
  fail = true;
  const result = await reader();
  assert.deepEqual(result.accounts.map(a => a.status), ['stale', 'live']);
  assert.equal(result.accounts[0].windows[0].usedPercent, 20);
  assert.doesNotMatch(JSON.stringify(result), /secret-error/);
});

test('Codex expired token uses labelled pool observation, never refreshes or sends expired credential', async t => {
  const f = await fixture(t, ['a']);
  f.entries[poolEntryKey('a')].expires = NOW - 1;
  f.state.accounts.a = { cooldowns: {}, usage: { observedAtMs: NOW - 10000, primary: { usedPercent: 80 } } };
  await f.save();
  const result = await createCodexReader({ agentDir: f.dir, now: () => NOW,
    fetch: () => assert.fail('must not send expired token') })();
  assert.equal(result.accounts[0].status, 'stale');
  assert.match(result.accounts[0].notice, /过期/);
  assert.equal(result.accounts[0].windows[0].label, '主窗口');
});

test('Codex disappearance during query does not resurrect removed accounts', async t => {
  const f = await fixture(t, ['a']);
  const result = await createCodexReader({ agentDir: f.dir, now: () => NOW, fetch: async () => {
    delete f.entries['openai-codex'];
    await f.save();
    return Response.json(usage());
  } })();
  assert.equal(result.accounts.length, 0);
  assert.match(result.message, /变化/);
});

test('Same Codex reader reflects later pool additions, removals and preference changes', async t => {
  const f = await fixture(t, ['a']);
  const reader = createCodexReader({ agentDir: f.dir, now: () => NOW, fetch: async () => Response.json(usage()) });
  assert.equal((await reader()).accounts.length, 1);
  const key = poolEntryKey('b');
  f.entries[key] = { type: 'oauth', accountId: 'b', access: 'secret-b', refresh: 'refresh-b', expires: NOW + 100000 };
  f.entries['openai-codex'].piOpenAIAccountPool.accounts.push({
    id: 'b', key, ordinal: 7, generation: 1, addedAt: NOW, email: 'b@example.com',
  });
  f.state.preferredAccountId = 'b';
  await f.save();
  const added = await reader();
  assert.equal(added.accounts.length, 2);
  assert.match(added.accounts[1].label, /^#7/);
  assert.equal(added.accounts[1].preferred, true);
  f.entries['openai-codex'].piOpenAIAccountPool.accounts.shift();
  // A left-behind credential is not a current pool member.
  await f.save();
  const removed = await reader();
  assert.equal(removed.accounts.length, 1);
  assert.match(removed.accounts[0].label, /^#7/);
});

test('Codex unavailable or malformed quota is never zero usage', async t => {
  const f = await fixture(t, ['a']);
  const result = await createCodexReader({ agentDir: f.dir, now: () => NOW,
    fetch: async () => Response.json({ rate_limit: { primary_window: { used_percent: '0' } } }) })();
  assert.equal(result.accounts[0].status, 'unavailable');
  assert.deepEqual(result.accounts[0].windows, []);
});

test('Codex rejects out-of-range percentages instead of replacing real quota with zero', async t => {
  const f = await fixture(t, ['a']);
  let percent = 20;
  const reader = createCodexReader({ agentDir: f.dir, now: () => NOW,
    fetch: async () => Response.json(usage(percent)) });
  assert.equal((await reader()).accounts[0].status, 'live');
  for (percent of [-1, 101, null, '0']) {
    const result = await reader();
    assert.equal(result.accounts[0].status, 'stale');
    assert.equal(result.accounts[0].windows[0].usedPercent, 20);
  }
});

test('Codex keeps observations across credential generations for the same account', async t => {
  const f = await fixture(t, ['a']);
  let fail = false;
  const reader = createCodexReader({ agentDir: f.dir, now: () => NOW, fetch: async () => {
    if (fail) throw new Error('offline');
    return Response.json(usage(20));
  } });
  const first = await reader();
  f.entries['openai-codex'].piOpenAIAccountPool.accounts[0].generation++;
  f.entries[poolEntryKey('a')].access = 'renewed-token';
  await f.save();
  fail = true;
  const result = await reader();
  assert.equal(result.accounts[0].id, first.accounts[0].id);
  assert.equal(result.accounts[0].status, 'stale');
  assert.equal(result.accounts[0].windows[0].usedPercent, 20);
});

test('Codex validates the camelCase percentage alias and bounds response size', async t => {
  const f = await fixture(t, ['a']);
  for (const percent of [0, 100, -1, 101]) {
    const raw = usage();
    delete raw.rate_limit.primary_window.used_percent;
    raw.rate_limit.primary_window.usedPercent = percent;
    const result = await createCodexReader({ agentDir: f.dir, now: () => NOW,
      fetch: async () => Response.json(raw) })();
    assert.equal(result.accounts[0].status, percent >= 0 && percent <= 100 ? 'live' : 'unavailable');
  }
  const oversized = await createCodexReader({ agentDir: f.dir, now: () => NOW,
    fetch: async () => Response.json({ ...usage(), padding: 'x'.repeat(256 * 1024) }) })();
  assert.equal(oversized.accounts[0].status, 'unavailable');
});

test('Codex uses the newest same-account observation but rejects invalid stored percentages', async t => {
  const f = await fixture(t, ['a']);
  let clock = NOW - 10000, fail = false;
  const reader = createCodexReader({ agentDir: f.dir, now: () => clock, fetch: async () => {
    if (fail) throw new Error('offline');
    return Response.json(usage(20));
  } });
  await reader();
  clock = NOW;
  fail = true;
  f.state.accounts.a = { cooldowns: {}, usage: { observedAtMs: NOW - 5000, primary: { usedPercent: 60 } } };
  await f.save();
  assert.equal((await reader()).accounts[0].windows[0].usedPercent, 60);
  f.state.accounts.a.usage.primary.usedPercent = -1;
  await f.save();
  const result = await reader();
  assert.equal(result.accounts[0].status, 'stale');
  assert.equal(result.accounts[0].windows[0].usedPercent, 60);
});

test('Codex mismatched credentials do not leave the machine', async t => {
  const f = await fixture(t, ['a']);
  f.entries[poolEntryKey('a')].accountId = 'other';
  await f.save();
  const result = await createCodexReader({ agentDir: f.dir, now: () => NOW,
    fetch: () => assert.fail('must not send wrong account token') })();
  assert.equal(result.accounts[0].status, 'unavailable');
  assert.match(result.accounts[0].notice, /不匹配/);
});

test('Codex damaged pool configuration fails visibly', async t => {
  const f = await fixture(t);
  f.entries['openai-codex'].piOpenAIAccountPool.v = 2;
  await f.save();
  const result = await createCodexReader({ agentDir: f.dir, fetch: () => assert.fail() })();
  assert.equal(result.accounts.length, 0);
  assert.match(result.message, /配置/);
});

test('Codex honors a migrated membership storage key when account identity matches', async t => {
  const f = await fixture(t, ['a']);
  const key = 'pi-openai-account-pool/legacy-key';
  f.entries[key] = f.entries[poolEntryKey('a')];
  delete f.entries[poolEntryKey('a')];
  f.entries['openai-codex'].piOpenAIAccountPool.accounts[0].key = key;
  await f.save();
  const result = await createCodexReader({ agentDir: f.dir, now: () => NOW,
    fetch: async () => Response.json(usage()) })();
  assert.equal(result.accounts[0].status, 'live');
});

test('Claude normalization preserves zero and unknown reset, rejects missing and invalid values', () => {
  const windows = claudeWindows({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 0 } } });
  assert.equal(windows[0].usedPercent, 0);
  assert.equal(windows[0].resetsAt, null);
  for (const payload of [null, {}, { rate_limits_available: true, rate_limits: null },
    { rate_limits_available: true, rate_limits: { five_hour: { utilization: -1 } } }]) {
    assert.throws(() => claudeWindows(payload));
  }
});

test('Claude scoped family windows override old fields without double counting', () => {
  const windows = claudeWindows({ rate_limits_available: true, rate_limits: {
    five_hour: { utilization: 0 }, seven_day_opus: { utilization: 20 },
    limits: [{ kind: 'weekly_scoped', percent: 31, scope: { model: { id: 'claude-opus-5-1' } } }],
  } });
  assert.equal(windows.length, 2);
  assert.equal(windows[1].usedPercent, 31);
});

test('Claude follows plugin config directory and refuses billing/backend overrides', () => {
  assert.equal(claudeEnvironment({ PI_CLAUDE_CODE_CONFIG_DIR: '/config/pi', CLAUDE_CONFIG_DIR: '/other' }).CLAUDE_CONFIG_DIR, '/config/pi');
  for (const env of [{ ANTHROPIC_API_KEY: 'secret' }, { ANTHROPIC_BASE_URL: 'https://example.com' },
    { CLAUDE_CODE_USE_VERTEX: '1' }]) assert.throws(() => claudeEnvironment(env), /backend_override/);
  assert.doesNotThrow(() => claudeEnvironment({ CLAUDE_CODE_USE_VERTEX: 'false' }));
  assert.equal(claudeEnvironment({}).CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, undefined);
});

test('Claude queries the official CLI with no prompt; preserves stale data on a failed lookup', async () => {
  let failure = false;
  const read = createClaudeReader({ env: {}, now: () => NOW, run: async (args, options) => {
    if (args[0] === 'auth') return loggedIn;
    assert.deepEqual(args, USAGE_ARGS);
    assert.equal(options.usage, true);
    if (failure) throw new Error('private upstream error');
    return claudeUsage;
  } });
  assert.equal((await read()).accounts[0].status, 'live');
  failure = true;
  const result = await read();
  assert.equal(result.accounts[0].status, 'stale');
  assert.equal(result.accounts[0].windows[0].usedPercent, 40);
  assert.doesNotMatch(JSON.stringify(result), /private upstream/);
});

test('Claude account switch during query discards the response', async () => {
  let count = 0;
  const read = createClaudeReader({ env: {}, run: async args => {
    if (args[0] !== 'auth') return claudeUsage;
    return ++count === 1 ? loggedIn : { ...loggedIn, orgId: 'org-2' };
  } });
  const result = await read();
  assert.equal(result.accounts.length, 0);
  assert.match(result.message, /变化/);
});

test('Claude never lends a previous login’s quota to a new login', async () => {
  let account = loggedIn, failed = false;
  const reader = createClaudeReader({ env: {}, run: async args => {
    if (args[0] === 'auth') return account;
    if (failed) throw new Error('usage failed');
    return claudeUsage;
  } });
  const first = await reader();
  account = { ...loggedIn, email: 'other@example.com', orgId: 'other-org' };
  failed = true;
  const second = await reader();
  assert.notEqual(second.accounts[0].id, first.accounts[0].id);
  assert.equal(second.accounts[0].status, 'unavailable');
  assert.deepEqual(second.accounts[0].windows, []);
});

test('Claude API-key login is not treated as subscription', async () => {
  const result = await createClaudeReader({ env: {}, run: async () => ({ loggedIn: true, authMethod: 'api_key' }) })();
  assert.equal(result.accounts.length, 0);
  assert.match(result.message, /订阅登录/);
});

test('CLI transport sends exactly get_usage; ignores other request IDs; rejects raw errors', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hud-cli-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const executable = join(dir, 'claude');
  await writeFile(executable, `#!${process.execPath}\n
process.stdin.once('data', chunk => {
  const request = JSON.parse(chunk);
  if (request.type !== 'control_request' || request.request.subtype !== 'get_usage' ||
      request.request.skip_behaviors !== true || 'prompt' in request) process.exit(7);
  if (process.env.TEST_MODE === 'hang') return;
  if (process.env.TEST_MODE === 'oversize') { process.stdout.write('x'.repeat(1100000)); return; }
  process.stdout.write(JSON.stringify({type:'control_response',response:{request_id:'wrong',subtype:'success',response:{wrong:true}}})+'\\n');
  const response = process.env.TEST_MODE === 'error'
    ? {subtype:'error',error:'secret upstream error'}
    : {subtype:'success',response:{rate_limits_available:true}};
  process.stdout.write(JSON.stringify({type:'control_response',response:{request_id:request.request_id,...response}})+'\\n');
});
setInterval(()=>{},1000);
`);
  await chmod(executable, 0o700);
  const options = { cwd: dir, env: { PI_CLAUDE_CODE_COMMAND: executable }, usage: true, timeoutMs: 5000 };
  assert.deepEqual(await runClaude(USAGE_ARGS, options), { rate_limits_available: true });
  await assert.rejects(runClaude(USAGE_ARGS, { ...options, env: { ...options.env, TEST_MODE: 'error' } }), /usage_failed/);
  await assert.rejects(runClaude(USAGE_ARGS, { ...options, env: { ...options.env, TEST_MODE: 'oversize' } }), /cli_size/);
  await assert.rejects(runClaude(USAGE_ARGS, { ...options, env: { ...options.env, TEST_MODE: 'hang' }, timeoutMs: 100 }), /cli_timeout/);
  await assert.rejects(runClaude(USAGE_ARGS, { ...options, signal: AbortSignal.timeout(100),
    env: { ...options.env, TEST_MODE: 'hang' } }), /cancelled/);
});
