import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { demoSnapshot } from '../ui/demo.mjs';

const context = {};
runInNewContext(readFileSync(new URL('../extension/presentation.js', import.meta.url), 'utf8'), context);
const P = context.Presentation;

test('Topbar defaults to consumed quota and identifies recent, not a fictional active session', () => {
  const now = Date.now(), provider = demoSnapshot(now).providers[0];
  const chip = P.chip(provider, P.defaults, now);
  assert.equal(chip.alias, '#1');
  assert.equal(chip.metrics[0].percent, '36%');
  assert.equal(chip.metrics[0].caption, '已用');
  assert.equal(P.accountBadge(provider.accounts[0], provider), '最近使用');
  assert.equal(chip.dots.length, 2);
  assert.equal(chip.dots[1].state, 'available');
});

test('Best-account selection ignores unavailable, blocked and stale accounts', () => {
  const now = Date.now(), provider = demoSnapshot(now).providers[0];
  const prefs = { ...P.defaults, chipMode: 'best' };
  assert.equal(P.select(provider, prefs, now).id, 'demo-codex-1');
  provider.accounts[0].blocked = true;
  assert.equal(P.select(provider, prefs, now).id, 'demo-codex-2');
  provider.accounts[1].status = 'stale';
  assert.equal(P.select(provider, prefs, now), null);
});

test('Remaining display preserves risk colors and does not aggregate accounts', () => {
  const now = Date.now(), provider = demoSnapshot(now).providers[0];
  provider.accounts[0].lastUsed = false;
  provider.accounts[1].lastUsed = true;
  const chip = P.chip(provider, { ...P.defaults, displayMode: 'remaining' }, now);
  assert.equal(chip.metrics[1].percent, '8%');
  assert.equal(chip.metrics[1].state, 'danger');
  assert.equal(chip.alias, '#2');
});

test('Unknown and reset-past values never imply unused quota', () => {
  const now = Date.now(), provider = demoSnapshot(now).providers[0], a = provider.accounts[0];
  a.windows[0].resetsAt = now - 1;
  assert.equal(P.metric(a, a.windows[0], P.defaults, now).state, 'stale');
  assert.match(P.metric(a, a.windows[0], P.defaults, now).caption, /上次/);
  assert.match(P.reset(null, now), /未知/);
  assert.match(P.reset(now - 1, now), /待刷新/);
  a.windows = [];
  assert.equal(P.chip(provider, P.defaults, now).metrics.length, 0);
});

test('Recovery uses latest exhausted reset per account, then earliest account recovery', () => {
  const now = Date.now(), provider = demoSnapshot(now).providers[0];
  for (const a of provider.accounts) for (const w of a.windows) w.usedPercent = 100;
  assert.equal(P.recovery(provider, now), now + 20 * 3600000);
  provider.accounts[1].windows[1].resetsAt = null;
  assert.equal(P.recovery(provider, now), null);
  provider.accounts[1].windows[0].usedPercent = 0;
  provider.accounts[1].windows[1].usedPercent = 0;
  assert.equal(P.recovery(provider, now), null);
});

test('Availability distinguishes usable quota from exhausted, blocked and unknown observations', () => {
  const now = Date.now(), account = demoSnapshot(now).providers[0].accounts[0];
  const check = (state, label) => {
    assert.equal(P.availability(account, now).state, state);
    assert.equal(P.availability(account, now).label, label);
  };
  account.windows[0].usedPercent = 99;
  check('available', '可用');
  account.windows[1].usedPercent = 100;
  check('unavailable', '不可用');
  account.windows[1].usedPercent = 64;
  account.blocked = true;
  check('unavailable', '不可用');
  const reset = account.windows[0].resetsAt;
  account.windows[0].resetsAt = now;
  check('unknown', '未知');
  account.windows[0].resetsAt = reset;
  account.status = 'stale';
  check('unknown', '未知');
  account.status = 'live';
  account.blocked = false;
  account.observedAt = now - 300001;
  check('unknown', '未知');
  account.observedAt = now;
  account.windows[0].resetsAt = now;
  check('unknown', '未知');
  account.windows = [];
  check('unknown', '未知');
  account.blocked = true;
  check('unavailable', '不可用');
});

test('All reset timestamps use Beijing time with a date when the reset is on another day', () => {
  const now = Date.UTC(2026, 11, 21, 0, 0);
  const providers = demoSnapshot(now).providers.filter(provider => ['codex', 'claude'].includes(provider.id));
  assert.deepEqual(providers.map(provider => provider.id), ['codex', 'claude']);
  for (const provider of providers) {
    const account = provider.accounts[0], [fiveHour, weekly] = account.windows;
    fiveHour.resetsAt = Date.UTC(2026, 11, 21, 8, 5);
    weekly.resetsAt = Date.UTC(2026, 11, 25, 1, 30);
    const metric = P.metric(account, fiveHour, P.defaults, now);
    assert.equal(metric.reset, '16:05 重置（北京时间）');
    assert.equal(metric.compactReset, '16:05重置');
    assert.equal(P.chip(provider, P.defaults, now).reset, '16:05重置');
    assert.equal(P.chip(provider, P.defaults, now).availability.label, '可用');
    assert.equal(P.metric(account, weekly, P.defaults, now).reset, '12-25 09:30 重置（北京时间）');
    assert.equal(P.metric(account, weekly, P.defaults, now).compactReset, '12-25 09:30重置');
    fiveHour.resetsAt = null;
    assert.equal(P.metric(account, fiveHour, P.defaults, now).reset, '重置时间未知');
    fiveHour.resetsAt = now;
    assert.equal(P.metric(account, fiveHour, P.defaults, now).reset, '重置时间已过，待刷新');
  }
});

test('Topbar compacts scoped provider window names without changing dropdown labels', () => {
  const now = Date.now();
  const account = {
    id: 'account', label: '#1', plan: '', status: 'live', notice: '', blocked: false,
    observedAt: now, windows: [
      { id: 'gemini-week', label: 'Gemini Models / Weekly Limit', usedPercent: 10, resetsAt: null },
      { id: 'gemini-five', label: 'Gemini Models / Five Hour Limit', usedPercent: 20, resetsAt: null },
      { id: 'claude-week', label: 'Claude and GPT models / Weekly Limit', usedPercent: 30, resetsAt: null },
    ],
  };
  assert.deepEqual(account.windows.map(window => P.metric(account, window, P.defaults, now).short),
    ['Gemini 周', 'Gemini 5h', 'Claude/GPT 周']);
  assert.equal(P.metric(account, account.windows[0], P.defaults, now).label,
    'Gemini Models / Weekly Limit');
});

test('Best mode reports all unavailable accounts in red, but empty or uncertain pools remain unknown', () => {
  const now = Date.now(), provider = demoSnapshot(now).providers[0];
  const prefs = { ...P.defaults, chipMode: 'best' };
  for (const account of provider.accounts) account.windows[0].usedPercent = 100;
  assert.equal(P.chip(provider, prefs, now).shown, null);
  assert.equal(P.chip(provider, prefs, now).availability.state, 'unavailable');
  provider.accounts[0].status = 'stale';
  assert.equal(P.chip(provider, prefs, now).availability.state, 'unknown');
  provider.accounts = [];
  assert.equal(P.chip(provider, prefs, now).availability.state, 'unknown');
});

test('Another source uses its registered title, alias and badge without a provider-id branch', () => {
  const now = Date.now();
  const provider = {
    ...demoSnapshot(now).providers[1], id: 'third', title: 'Third',
    accountAlias: '第三方账号', accountBadge: '自定义标记',
  };
  assert.equal(P.chip(provider, P.defaults, now).alias, '第三方账号');
  assert.equal(P.accountBadge(provider.accounts[0], provider), '自定义标记');
});

test('Retry notice distinguishes cooldown from due retry without changing stale observations', () => {
  const now = new Date(2026, 9, 26, 10, 0).getTime();
  const account = {
    ...demoSnapshot(now).providers[1].accounts[0],
    status: 'stale', notice: 'CLI 暂未返回额度。', retryAt: now + 300000,
  };
  assert.match(P.queryNotice(account, now), /最早 10:05 自动重试/);
  assert.match(P.queryNotice(account, now + 300000), /等待下一轮自动重试/);
  assert.equal(P.availability(account, now).state, 'unknown');
  account.retryAt = null;
  assert.equal(P.queryNotice(account, now), account.notice);
});
