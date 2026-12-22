import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { accountKey, maskedEmail, provider } from './model.mjs';

const EMAIL = /^[\w.+-]+@[\w.-]+$/;
const QUOTA = /^(.{1,100}): (\d{1,3})% remaining$/;

export function parseAgyStatus(output) {
  if (typeof output !== 'string' || output.length > 128 * 1024) throw new Error('invalid_status');
  const lines = output.trim().split('\n').map(line => line.trimEnd());
  const savedAt = lines.indexOf('Saved accounts:');
  const quotaAt = lines.indexOf('Active quota:');
  const active = lines[0]?.match(/^Active: ([\w.+-]+@[\w.-]+)$/)?.[1]?.toLowerCase();
  if (!active || !EMAIL.test(active) || savedAt !== 1 || quotaAt < 2 || quotaAt === lines.length - 1)
    throw new Error('invalid_status');

  const accounts = lines.slice(savedAt + 1, quotaAt).map((line, index) => {
    const match = line.match(new RegExp(`^${index + 1}\\. ([\\w.+-]+@[\\w.-]+)$`));
    if (!match) throw new Error('invalid_status');
    return match[1].toLowerCase();
  });
  if (new Set(accounts).size !== accounts.length) throw new Error('invalid_status');
  if (!accounts.includes(active)) accounts.push(active);

  const quotaLines = lines.slice(quotaAt + 1);
  if (quotaLines.length === 1 && quotaLines[0] === 'Unavailable')
    return { active, accounts, windows: [] };
  const windows = quotaLines.map((line, index) => {
    const match = line.match(QUOTA);
    if (!match) throw new Error('invalid_status');
    const remaining = Number(match[2]);
    if (remaining < 0 || remaining > 100) throw new Error('invalid_status');
    const label = match[1].replace(/ Remaining$/, '');
    return {
      id: accountKey('agy-window', label, index),
      label, usedPercent: 100 - remaining, resetsAt: null,
    };
  });
  return { active, accounts, windows };
}

export function parseAgyUsage(output, expected) {
  if (typeof output !== 'string' || output.length > 128 * 1024) throw new Error('invalid_usage');
  const payload = JSON.parse(output);
  const groups = payload?.command?.data?.groups;
  if (payload?.status !== 'SUCCESS' || payload?.command?.name !== 'usage' ||
      !Array.isArray(groups) || !groups.length || !Array.isArray(expected))
    throw new Error('invalid_usage');
  const windows = [];
  for (const group of groups) {
    if (typeof group?.name !== 'string' || group.name.length < 1 || group.name.length > 80 ||
        /[\u0000-\u001f\u007f-\u009f]/.test(group.name) || !Array.isArray(group.buckets))
      throw new Error('invalid_usage');
    for (const bucket of group.buckets) {
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(bucket?.id) ||
          typeof bucket.name !== 'string' || bucket.name.length < 1 || bucket.name.length > 100 ||
          /[\u0000-\u001f\u007f-\u009f]/.test(bucket.name) ||
          !Number.isFinite(bucket.remaining_fraction) ||
          bucket.remaining_fraction < 0 || bucket.remaining_fraction > 1) throw new Error('invalid_usage');
      const label = `${group.name} / ${bucket.name}`.replace(/ Remaining$/, '');
      const usedPercent = (1 - bucket.remaining_fraction) * 100;
      let resetsAt = null;
      if (bucket.reset_time !== undefined) {
        if (typeof bucket.reset_time !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(bucket.reset_time))
          throw new Error('invalid_usage');
        resetsAt = Date.parse(bucket.reset_time);
        if (!Number.isFinite(resetsAt)) throw new Error('invalid_usage');
      }
      windows.push({
        id: accountKey('agy-window', group.name, bucket.id), label, usedPercent, resetsAt,
      });
    }
  }
  if (windows.length !== expected.length || windows.some((window, index) =>
    window.label !== expected[index].label || Math.abs(window.usedPercent - expected[index].usedPercent) > 0.51))
    throw new Error('usage_mismatch');
  return windows;
}

export function runAgy(command, args, { signal, timeoutMs = 20_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      encoding: 'utf8', maxBuffer: 128 * 1024, timeout: timeoutMs, signal,
    }, (error, stdout) => {
      if (signal?.aborted) return reject(signal.reason ?? new Error('cancelled'));
      if (error) return reject(new Error('agy_failed'));
      resolve(stdout);
    });
  });
}

export function createAgyReader({
  env = process.env, now = Date.now, run = runAgy,
  command = join(env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'),
    'npm/node_modules/@maxiaochao/pi-agy-account-pool/bin/agy-pool'),
  usageCommand = env.PI_AGY_COMMAND || 'agy',
} = {}) {
  const cached = new Map();
  return async function readAgy(signal) {
    signal?.throwIfAborted();
    const [statusResult, usageResult] = await Promise.allSettled([
      run(command, ['status'], { signal }),
      run(usageCommand, ['usage', '--json'], { signal }),
    ]);
    if (signal?.aborted) throw signal.reason ?? new Error('cancelled');
    let status;
    try {
      if (statusResult.status !== 'fulfilled') throw statusResult.reason;
      status = parseAgyStatus(statusResult.value);
    } catch {
      return provider('agy', [], '无法读取 AGY 账号池。请在 pi 中运行 /agy_pool status。');
    }

    if (status.windows.length) {
      if (usageResult.status === 'fulfilled') {
        try {
          status.windows = parseAgyUsage(usageResult.value, status.windows);
        } catch {
          // The pool status remains valid quota. Only reset times stay unknown.
        }
      }
      cached.set(status.active, { observedAt: now(), windows: status.windows });
    }
    const members = new Set(status.accounts);
    for (const email of cached.keys()) if (!members.has(email)) cached.delete(email);
    const accounts = status.accounts.map((email, index) => {
      const active = email === status.active;
      const observation = cached.get(email);
      const live = active && status.windows.length > 0;
      return {
        id: accountKey('agy', email),
        label: `#${index + 1} · ${maskedEmail(email)}`,
        plan: '',
        lastUsed: active,
        status: live ? 'live' : observation ? 'stale' : 'unavailable',
        notice: live ? '' : observation
          ? active ? '当前额度查询失败，显示上次观测。' : '非当前登录，显示上次观测。'
          : active ? '当前额度查询失败。请运行 /agy_pool status 检查。'
            : 'AGY 仅能查询当前登录额度；切换账号后自动更新。',
        blocked: false,
        observedAt: observation?.observedAt ?? null,
        windows: observation?.windows ?? [],
      };
    });
    return provider('agy', accounts);
  };
}

export { createAgyReader as createReader };
