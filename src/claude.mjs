import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { accountKey, planName, provider } from './model.mjs';

const helper = fileURLToPath(new URL('./claude-terminal.py', import.meta.url));
const windowLabels = {
  five_hour: '5 小时', seven_day: '7 天 · 全部模型',
  weekly_opus: '7 天 · opus', weekly_sonnet: '7 天 · sonnet',
  weekly_haiku: '7 天 · haiku', weekly_fable: '7 天 · fable',
};
const ERRORS = {
  terminal_missing: '缺少终端依赖 python3-pyte。',
  terminal_size: 'Claude 终端输出过大，已中止读取。',
  cage_unavailable: '无法打开 cage-shell。请检查 Cage 和代理。',
  identity_missing: 'Cage 未提供 Claude 账号身份。',
  claude_unavailable: 'Claude 未进入可查询状态。请在 Cage 中检查登录或启动提示。',
  not_subscription: '无法确认 Cage 中的 Claude 订阅。',
  command_unavailable: 'Claude 没有识别 /usage 命令。',
  usage_missing: 'Claude /usage 暂未返回额度。',
  invalid_usage: 'Claude /usage 额度格式不兼容。',
};
const retryTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function validWindows(raw) {
  if (!Array.isArray(raw) || !raw.length) return null;
  const windows = [];
  for (const w of raw) {
    if (!w || !Object.hasOwn(windowLabels, w.id) ||
        !Number.isFinite(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100 ||
        (w.resetsAt !== null && !Number.isFinite(w.resetsAt))) return null;
    windows.push({ id: w.id, label: windowLabels[w.id], usedPercent: w.usedPercent, resetsAt: w.resetsAt });
  }
  return windows;
}

function runTerminal({ env, signal, timeoutMs, now }) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = execFile('/usr/bin/python3', ['-B', helper, String(timeoutMs), String(now)], {
      env, timeout: timeoutMs + 2_000, maxBuffer: 64 * 1024,
    }, (error, stdout) => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return reject(signal.reason);
      if (error) return resolve({ error: error.code === 'ENOENT' ? 'terminal_missing' : 'terminal_failed' });
      try { resolve(JSON.parse(stdout)); }
      catch { resolve({ error: 'terminal_failed' }); }
    });
    const abort = () => child.kill();
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export function createClaudeReader({ env = process.env, now = Date.now, timeoutMs = 35_000, run = runTerminal } = {}) {
  let lastId = '', previous = null, cooldown = null, failures = 0, retryAt = 0;
  return async signal => {
    signal?.throwIfAborted();
    if (now() < retryAt) return cooldown;
    let data;
    try { data = await run({ env, signal, timeoutMs, now: now() }); }
    catch { data = { error: 'terminal_failed' }; }
    signal?.throwIfAborted();
    const accountId = typeof data?.account === 'string' && data.account ? accountKey('claude-cage', data.account) : '';
    const windows = !data?.error && accountId ? validWindows(data.windows) : null;
    if (!windows) {
      const code = data?.error ? (Object.hasOwn(ERRORS, data.error) ? data.error : 'terminal_failed')
        : accountId ? 'invalid_usage' : 'identity_missing';
      const notice = ERRORS[code] ?? 'Cage 中的 Claude 额度查询失败。';
      if (accountId !== lastId) { failures = 0; previous = null; lastId = accountId; }
      failures = Math.min(failures + 1, 4);
      retryAt = now() + Math.min(300_000 * 2 ** (failures - 1), 1_800_000);
      if (!accountId || code === 'not_subscription') {
        previous = null;
        cooldown = provider('claude', [], `${notice} 暂停额度查询，最早 ${retryTime.format(retryAt)} 自动重试。`);
        return cooldown;
      }
      cooldown = provider('claude', [{
        id: accountId, label: 'Cage 所选账号', plan: planName(data?.plan) || previous?.plan || '',
        status: previous ? 'stale' : 'unavailable', observedAt: previous?.observedAt ?? null,
        notice, queryError: code, retryAt, blocked: false, windows: previous?.windows ?? [],
      }]);
      return cooldown;
    }
    lastId = accountId;
    failures = 0;
    retryAt = 0;
    cooldown = null;
    previous = {
      id: accountId, label: 'Cage 所选账号', plan: planName(data.plan),
      status: 'live', observedAt: now(), notice: '', queryError: '', retryAt: null,
      blocked: false, windows,
    };
    return provider('claude', [previous]);
  };
}

export { createClaudeReader as createReader };
