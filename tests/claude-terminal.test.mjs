import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, copyFile, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createClaudeReader } from '../src/claude.mjs';

const NOW = Date.parse('2026-12-15T07:00:00Z');
const pythonUserBase = execFileSync('/usr/bin/python3', ['-m', 'site', '--user-base'], { encoding: 'utf8' }).trim();

async function fixture(t, mode = 'live', cageId = 'private-cage-id') {
  const HOME = await mkdtemp(join(tmpdir(), 'hud-cage-'));
  t.after(() => rm(HOME, { recursive: true, force: true }));
  const exe = join(HOME, 'claude');
  await copyFile(new URL('./fixtures/claude-terminal.py', import.meta.url), exe);
  await chmod(exe, 0o700);
  // Only this Bash startup file is loaded. Cage's real shell is not entered.
  await writeFile(join(HOME, '.bashrc'), `cage-shell() {
    PS1='cage % ' exec /bin/bash --noprofile --norc -i
  }
`);
  const pidFile = join(HOME, 'pid');
  const env = { HOME, PATH: `${HOME}:/usr/bin:/bin`, TEST_PID: pidFile, TEST_MODE: mode,
    CAGE_CLAUDE_ACCOUNT_ID: cageId, LANG: 'C.UTF-8', PYTHONUSERBASE: pythonUserBase };
  return { env, pidFile, read: createClaudeReader({ env, now: () => NOW, timeoutMs: 2000 }) };
}

async function noChild(pidFile) {
  const pid = Number(await readFile(pidFile, 'utf8'));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
}

test('Claude opens cage-shell and submits only the recognized /usage command on a PTY', async t => {
  const f = await fixture(t);
  const result = await f.read();
  assert.equal(result.accounts[0]?.status, 'live', result.message);
  assert.equal(result.accounts[0].plan, 'pro');
  assert.deepEqual(result.accounts[0].windows.map(({ id, usedPercent, resetsAt }) => [id, usedPercent, resetsAt]), [
    ['five_hour', 0, Date.parse('2026-12-15T09:00:00Z')],
    ['seven_day', 42, Date.parse('2026-12-19T07:30:00Z')],
    ['weekly_sonnet', 19, null],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /private-cage-id|private-user|test-secret/);
  await noChild(f.pidFile);
});

test('Claude parses window headings with promo suffixes while ignoring Extra usage', async t => {
  const f = await fixture(t, 'promo');
  const result = await f.read();
  assert.equal(result.accounts[0]?.status, 'live', result.message);
  assert.equal(result.accounts[0].plan, 'pro');
  assert.deepEqual(result.accounts[0].windows.map(({ id, usedPercent, resetsAt }) => [id, usedPercent, resetsAt]), [
    ['five_hour', 5, Date.parse('2026-12-15T09:00:00Z')],
    ['seven_day', 20, Date.parse('2026-12-19T07:30:00Z')],
    ['weekly_sonnet', 19, null],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /private-cage-id|private-user|test-secret/);
  await noChild(f.pidFile);
});

test('Claude parses tall and overflowing /usage screens when breakdown pushes footer past 48 rows', async t => {
  for (const mode of ['tall', 'overflow']) {
    const f = await fixture(t, mode);
    const result = await f.read();
    assert.equal(result.accounts[0]?.status, 'live', `${mode}: ${result.message || result.accounts[0]?.notice}`);
    assert.equal(result.accounts[0].plan, 'pro');
    assert.deepEqual(result.accounts[0].windows.map(({ id, usedPercent, resetsAt }) => [id, usedPercent, resetsAt]), [
      ['five_hour', 38, Date.parse('2026-12-15T09:00:00Z')],
      ['seven_day', 62, Date.parse('2026-12-19T07:30:00Z')],
    ]);
    await noChild(f.pidFile);
  }
});

test('Claude stops without submitting /usage when there is no matching slash command', async t => {
  const f = await fixture(t, 'no-command');
  const result = await f.read();
  assert.equal(result.accounts[0]?.status, 'unavailable');
  assert.equal(result.accounts[0]?.queryError, 'command_unavailable');
  assert.deepEqual(result.accounts[0].windows, []);
  await noChild(f.pidFile);
  await assert.rejects(readFile(`${f.pidFile}.unexpected`), { code: 'ENOENT' });
});

test('Claude rejects login prompt, invalid percentage, oversized output and missing Cage account', async t => {
  for (const [mode, cageId, queryError] of [
    ['login', 'private-cage-id', 'claude_unavailable'],
    ['invalid', 'private-cage-id', 'invalid_usage'],
    ['oversize', 'private-cage-id', 'terminal_size'],
    ['live', '', null],
  ]) {
    const f = await fixture(t, mode, cageId);
    const result = await f.read();
    if (queryError) {
      assert.equal(result.accounts[0]?.status, 'unavailable');
      assert.equal(result.accounts[0]?.queryError, queryError);
      assert.deepEqual(result.accounts[0].windows, []);
      await noChild(f.pidFile);
    } else {
      assert.deepEqual(result.accounts, []);
      assert.match(result.message, /身份/);
    }
  }
});

test('Claude cancellation drains the PTY and CLI before rejecting', async t => {
  const f = await fixture(t, 'hang');
  const controller = new AbortController();
  const waiting = f.read(controller.signal);
  for (let i = 0; i < 100; i++) {
    if (await readFile(f.pidFile).catch(() => null)) break;
    await delay(10);
  }
  controller.abort(new Error('cancelled by monitor'));
  await assert.rejects(waiting, /cancelled by monitor/);
  await noChild(f.pidFile);
});
