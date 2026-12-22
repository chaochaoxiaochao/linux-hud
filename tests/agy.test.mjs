import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgyReader, parseAgyStatus, parseAgyUsage } from '../src/agy.mjs';

const NOW = 1_800_000_000_000;
const usage = ({ fraction = 0.75, resetTime = '2027-01-15T08:30:00Z' } = {}) => JSON.stringify({
  status: 'SUCCESS',
  command: { name: 'usage', data: { groups: [
    { name: 'Claude', buckets: [{ id: 'claude-default', name: 'Default', remaining_fraction: fraction }] },
    { name: 'Gemini', buckets: [{
      id: 'gemini-pro', name: 'Pro', remaining_fraction: 0.2,
      ...(resetTime === null ? {} : { reset_time: resetTime }),
    }] },
  ] } },
});
const status = ({ active = 'alice@example.com', quota = [
  'Claude / Default: 75% remaining',
  'Gemini / Pro: 20% remaining',
] } = {}) => [
  `Active: ${active}`,
  'Saved accounts:',
  '1. alice@example.com',
  '2. bob@example.com',
  'Active quota:',
  ...quota,
].join('\n');

test('AGY status parsing accepts only the account-pool format and converts remaining quota to used quota', () => {
  const parsed = parseAgyStatus(status());
  assert.equal(parsed.active, 'alice@example.com');
  assert.deepEqual(parsed.accounts, ['alice@example.com', 'bob@example.com']);
  assert.deepEqual(parsed.windows.map(window => [window.label, window.usedPercent, window.resetsAt]), [
    ['Claude / Default', 25, null],
    ['Gemini / Pro', 80, null],
  ]);
  assert.equal(parseAgyStatus(status({ quota: ['Gemini / Weekly Limit Remaining: 70% remaining'] }))
    .windows[0].label, 'Gemini / Weekly Limit');
  for (const malformed of [
    'Active: alice@example.com\nSaved accounts:\nActive quota:',
    status({ quota: ['Gemini: 101% remaining'] }),
    status().replace('Active: alice@example.com', 'Active: not-an-email'),
  ]) assert.throws(() => parseAgyStatus(malformed));
});

test('AGY usage parsing preserves exact reset timestamps and validates it against pool status', () => {
  const expected = parseAgyStatus(status()).windows;
  const parsed = parseAgyUsage(usage(), expected);
  assert.deepEqual(parsed.map(window => [window.label, window.usedPercent, window.resetsAt]), [
    ['Claude / Default', 25, null],
    ['Gemini / Pro', 80, Date.parse('2027-01-15T08:30:00Z')],
  ]);
  assert.equal(parseAgyUsage(usage({ resetTime: null }), expected)[1].resetsAt, null);
  for (const malformed of [
    usage({ fraction: 1.1 }),
    usage({ resetTime: 'tomorrow' }),
    usage({ fraction: 0.7 }),
    '{}',
  ]) assert.throws(() => parseAgyUsage(malformed, expected));
});

test('AGY reader shows every saved account but publishes live quota only for the verified active login', async () => {
  const calls = [];
  const reader = createAgyReader({ now: () => NOW, run: async (command, args, options) => {
    calls.push({ command, args, options });
    return args[0] === 'status' ? status() : usage();
  }, command: '/pi/npm/node_modules/@maxiaochao/pi-agy-account-pool/bin/agy-pool', usageCommand: '/agy' });
  const result = await reader(new AbortController().signal);
  assert.equal(result.id, 'agy');
  assert.equal(result.accounts.length, 2);
  assert.deepEqual(calls.map(call => call.args), [['status'], ['usage', '--json']]);
  assert.equal(calls[0].command, '/pi/npm/node_modules/@maxiaochao/pi-agy-account-pool/bin/agy-pool');
  assert.equal(calls[1].command, '/agy');
  assert.equal(result.accounts[0].windows[1].resetsAt, Date.parse('2027-01-15T08:30:00Z'));
  assert.equal(result.accounts[0].label, '#1 · al•••@example.com');
  assert.equal(result.accounts[0].lastUsed, true);
  assert.equal(result.accounts[0].status, 'live');
  assert.equal(result.accounts[0].observedAt, NOW);
  assert.equal(result.accounts[0].windows[0].usedPercent, 25);
  assert.equal(result.accounts[1].status, 'unavailable');
  assert.deepEqual(result.accounts[1].windows, []);
  assert.doesNotMatch(JSON.stringify(result), /alice@example\.com|bob@example\.com/);
});

test('AGY reader keeps observations with their account after switching and after a quota lookup failure', async () => {
  let output = status();
  const reader = createAgyReader({ now: () => NOW, run: async () => output, command: '/agy-pool' });
  await reader();
  output = status({ active: 'bob@example.com', quota: ['Gemini / Pro: 60% remaining'] });
  const switched = await reader();
  assert.deepEqual(switched.accounts.map(account => account.status), ['stale', 'live']);
  assert.equal(switched.accounts[0].windows[0].usedPercent, 25);
  assert.equal(switched.accounts[1].windows[0].usedPercent, 40);
  output = status({ active: 'bob@example.com', quota: ['Unavailable'] });
  const failed = await reader();
  assert.equal(failed.accounts[1].status, 'stale');
  assert.equal(failed.accounts[1].observedAt, NOW);
  assert.match(failed.accounts[1].notice, /查询失败/);
});

test('AGY reader safely falls back when usage JSON does not match pool status', async () => {
  const reader = createAgyReader({ command: '/agy-pool', usageCommand: '/agy', run: async (_command, args) =>
    args[0] === 'status' ? status() : usage({ fraction: 0.7 }) });
  const result = await reader();
  assert.equal(result.accounts[0].windows[0].usedPercent, 25);
  assert.equal(result.accounts[0].windows[1].resetsAt, null);
});

test('AGY reader propagates cancellation during the usage query', async () => {
  const controller = new AbortController();
  const reader = createAgyReader({ command: '/agy-pool', usageCommand: '/agy', run: async (_command, args, { signal }) => {
    if (args[0] === 'status') return status();
    controller.abort(new Error('stop usage'));
    throw signal.reason;
  } });
  await assert.rejects(reader(controller.signal), /stop usage/);
});

test('AGY reader forwards cancellation and does not expose command errors', async () => {
  const controller = new AbortController();
  const secret = 'private-keyring-error';
  const reader = createAgyReader({ command: '/agy-pool', run: async (_command, _args, { signal }) => {
    assert.equal(signal, controller.signal);
    throw new Error(secret);
  } });
  const failed = await reader(controller.signal);
  assert.deepEqual(failed.accounts, []);
  assert.doesNotMatch(JSON.stringify(failed), new RegExp(secret));

  const cancelled = createAgyReader({ command: '/agy-pool', run: async (_command, _args, { signal }) => {
    controller.abort(new Error('stop'));
    throw signal.reason;
  } });
  await assert.rejects(cancelled(controller.signal), /stop/);
});

test('AGY reader runs pool status and usage JSON in parallel', async () => {
  let releaseStatus, releaseUsage;
  const started = [];
  const reader = createAgyReader({
    now: () => NOW,
    command: '/agy-pool',
    usageCommand: '/agy',
    run: (_command, args) => {
      started.push(args[0]);
      return new Promise(resolve => {
        if (args[0] === 'status') releaseStatus = () => resolve(status());
        else releaseUsage = () => resolve(usage());
      });
    },
  });
  const pending = reader(new AbortController().signal);
  await Promise.resolve();
  assert.deepEqual(started, ['status', 'usage']);
  releaseUsage();
  releaseStatus();
  const result = await pending;
  assert.equal(result.accounts[0].status, 'live');
  assert.equal(result.accounts[0].windows[1].resetsAt, Date.parse('2027-01-15T08:30:00Z'));
});
