import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCodexReader } from '../src/codex.mjs';
import { poolEntryKey } from '../src/pool.mjs';

const NOW = Date.now();
const usage = (used = 20) => ({
  plan_type: 'plus', rate_limit: { allowed: true, limit_reached: false,
    primary_window: { used_percent: used, limit_window_seconds: 18000, reset_at: (NOW + 3600_000) / 1000 },
    secondary_window: { used_percent: 65, limit_window_seconds: 604800 },
  },
});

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

test('Codex hard-times-out a fetch that ignores abort and keeps prior observation stale', async t => {
  const f = await fixture(t, ['a']);
  let hang = false;
  const reader = createCodexReader({
    agentDir: f.dir, now: () => NOW, timeoutMs: 30,
    fetch: async () => hang ? new Promise(() => {}) : Response.json(usage(20)),
  });
  assert.equal((await reader()).accounts[0].status, 'live');
  hang = true;
  const result = await reader();
  assert.equal(result.accounts[0].status, 'stale');
  assert.equal(result.accounts[0].windows[0].usedPercent, 20);
  assert.match(result.accounts[0].notice, /失败/);
});

test('Codex cancels unread body on non-OK responses', async t => {
  const f = await fixture(t, ['a']);
  let cancelled = false;
  const body = new ReadableStream({
    cancel() { cancelled = true; },
  });
  const result = await createCodexReader({
    agentDir: f.dir, now: () => NOW,
    fetch: async () => new Response(body, { status: 502 }),
  })();
  assert.equal(result.accounts[0].status, 'unavailable');
  assert.equal(cancelled, true);
});
