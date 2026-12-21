import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOURCES, createReaders } from '../src/sources.mjs';
import { createMonitor } from '../src/monitor.mjs';
import { provider } from '../src/model.mjs';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const extra = {
  id: 'test-source', title: 'Test', panelTitle: 'Test quota', subtitle: 'Synthetic',
  position: 3, accountAlias: '测试账号', accountBadge: '',
  managementTitle: 'Test', managementNotice: 'Synthetic only', reader: 'test-source.mjs',
};

test('One registered source supplies backend, panel and account-management metadata', () => {
  assert.deepEqual(SOURCES.map(s => s.id), ['codex', 'claude', 'agy']);
  for (const source of SOURCES) {
    const p = provider(source.id);
    assert.equal(p.title, source.title);
    assert.equal(p.panelTitle, source.panelTitle);
    assert.equal(p.accountAlias, source.accountAlias);
    assert.ok(source.reader.endsWith('.mjs'));
    assert.ok(source.managementNotice);
  }
  assert.throws(() => provider('unregistered'), /source/i);
});

test('An additional source registers without adding provider branches to the monitor', async () => {
  const definitions = [...SOURCES, extra], loaded = [], optionsSeen = [];
  const env = { PI_CODING_AGENT_DIR: '/synthetic' };
  const readers = await createReaders({ definitions, env, load: async path => {
    loaded.push(path);
    const source = definitions.find(s => path.endsWith(`/${s.reader}`));
    return { createReader: options => {
      optionsSeen.push(options);
      return async signal => {
        assert.equal(signal.aborted, false);
        return { id: source.id, accounts: [], message: '' };
      };
    } };
  } });
  assert.equal(loaded.length, definitions.length);
  assert.ok(optionsSeen.every(o => o.env === env));
  let snapshot;
  const monitor = createMonitor(readers, value => { snapshot = value; });
  try {
    await monitor.refresh();
    const p = snapshot.providers.find(p => p.id === extra.id);
    assert.equal(p.title, 'Test');
    assert.equal(p.panelTitle, 'Test quota');
    assert.equal(p.accountAlias, '测试账号');
  } finally { monitor.stop(); }
});

test('Source registration fails visibly for duplicates, unsafe module paths or missing factories', async () => {
  await assert.rejects(createReaders({ definitions: [extra, extra] }), /source/i);
  await assert.rejects(createReaders({ definitions: [{ ...extra, reader: '../private.mjs' }] }), /source/i);
  await assert.rejects(createReaders({ definitions: [extra], load: async () => ({}) }), /createReader/);
});

test('Registered adapter cannot publish a result for another source', async () => {
  const readers = await createReaders({ definitions: [extra], load: async () => ({
    createReader: () => async () => ({ id: 'claude', accounts: [], message: '' }),
  }) });
  await assert.rejects(readers[extra.id](), /identity/i);
});

test('Third registered source carries quota through the monitor and shared presentation', async () => {
  const now = 1_000_000;
  const account = {
    id: 'synthetic-account', label: '合成测试账号', plan: 'test',
    status: 'live', notice: '', blocked: false, observedAt: now,
    windows: [{ id: 'daily', label: '每日', usedPercent: 32, resetsAt: now + 3600000 }],
  };
  const readers = await createReaders({ definitions: [extra], load: async () => ({
    createReader: () => async () => ({
      id: extra.id, accounts: [account], message: '',
      title: 'Reader must not override registered metadata',
    }),
  }) });
  let snapshot;
  const monitor = createMonitor(readers, s => { snapshot = s; }, { now: () => now });
  try {
    await monitor.refresh();
    const result = snapshot.providers[0];
    assert.equal(result.title, extra.title);
    assert.deepEqual(result.accounts, [account]);
    const context = {};
    runInNewContext(readFileSync(new URL('../extension/presentation.js', import.meta.url), 'utf8'), context);
    const P = context.Presentation;
    const chip = P.chip(result, P.defaults, now);
    assert.equal(chip.alias, extra.accountAlias);
    assert.equal(chip.availability.state, 'available');
    assert.equal(chip.metrics[0].percent, '32%');
    assert.equal(chip.metrics[0].label, '每日');
  } finally { monitor.stop(); }
});

test('A third source lookup failure keeps its registration and does not hide a successful sibling', async () => {
  const readers = await createReaders({ definitions: [SOURCES[0], extra], load: async path => ({
    createReader: () => async () => {
      if (path.endsWith(`/${extra.reader}`)) throw new Error('synthetic private error');
      return { id: SOURCES[0].id, accounts: [], message: 'sibling succeeded' };
    },
  }) });
  let snapshot;
  const monitor = createMonitor(readers, s => { snapshot = s; });
  try {
    await monitor.refresh();
    const result = snapshot.providers.find(p => p.id === extra.id);
    assert.equal(result.title, extra.title);
    assert.equal(result.panelTitle, extra.panelTitle);
    assert.deepEqual(result.accounts, []);
    assert.equal(result.message, '额度读取失败，请刷新。');
    assert.equal(snapshot.providers[0].message, 'sibling succeeded');
    assert.doesNotMatch(JSON.stringify(snapshot), /synthetic private error/);
  } finally { monitor.stop(); }
});

test('Monitor stop reaches a registered third source and publishes no cancelled result', async () => {
  let entered, cancelled, signal;
  const started = new Promise(resolve => { entered = resolve; });
  const aborted = new Promise(resolve => { cancelled = resolve; });
  const readers = await createReaders({ definitions: [extra], load: async () => ({
    createReader: () => s => {
      signal = s;
      entered();
      return new Promise((_resolve, reject) => s.addEventListener('abort', () => {
        cancelled();
        reject(s.reason);
      }, { once: true }));
    },
  }) });
  const published = [];
  const monitor = createMonitor(readers, s => published.push(s));
  const running = monitor.refresh();
  await started;
  const count = published.length;
  monitor.stop();
  await aborted;
  await running;
  assert.equal(signal.aborted, true);
  assert.equal(published.length, count);
});
