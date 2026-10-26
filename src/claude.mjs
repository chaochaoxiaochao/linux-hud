import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountKey, maskedEmail, planName, provider } from './model.mjs';

export const USAGE_ARGS = [
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json',
  '--verbose', '--no-session-persistence', '--strict-mcp-config',
  '--mcp-config', '{"mcpServers":{}}', '--settings', '{"disableAllHooks":true}',
];
const REQUEST_ID = 'pi-quota-hud-usage';
const REQUEST = {
  type: 'control_request', request_id: REQUEST_ID,
  request: { subtype: 'get_usage', skip_behaviors: true },
};

export function claudeEnvironment(input) {
  const env = { ...input };
  const keys = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_FOUNDRY_API_KEY'];
  const flags = ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'];
  if (keys.some(k => env[k]) || flags.some(k => env[k] && !['0', 'false', 'no', 'off'].includes(env[k].trim().toLowerCase()))) {
    throw new Error('backend_override');
  }
  if (env.PI_CLAUDE_CODE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = env.PI_CLAUDE_CODE_CONFIG_DIR;
  delete env.CLAUDE_CODE_EXTRA_BODY;
  // Unlike a model worker, this process must perform the usage lookup.
  // CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC suppresses it in CLI 2.1.301.
  Object.assign(env, { DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' });
  return env;
}

// Bounded CLI control channel. No user message, prompt, or model turn is sent.
export function runClaude(args, { env, cwd, signal, usage = false, timeoutMs = 35_000 }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const child = spawn(env.PI_CLAUDE_CODE_COMMAND || 'claude', args, {
      env, cwd, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buffer = '', bytes = 0, outcome, settled = false;
    const kill = () => {
      if (!child.pid) return;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    };
    const finish = (error, value) => {
      if (outcome) return;
      outcome = { error, value };
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      kill();
    };
    const settle = () => {
      if (settled) return;
      settled = true;
      if (!outcome) finish(new Error('cli_exited'));
      outcome.error ? reject(outcome.error) : resolve(outcome.value);
    };
    const abort = () => finish(new Error('cancelled'));
    const timer = setTimeout(() => finish(new Error('cli_timeout')), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', () => { finish(new Error('cli_missing')); settle(); });
    child.stdin.on('error', () => finish(new Error('cli_input')));
    child.on('close', code => {
      if (!outcome && !usage && code === 0) {
        try { finish(null, JSON.parse(buffer)); } catch { finish(new Error('cli_schema')); }
      }
      settle();
    });
    child.stderr.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) finish(new Error('cli_size'));
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 1024 * 1024) return finish(new Error('cli_size'));
      buffer += chunk;
      if (!usage) return;
      for (let at; (at = buffer.indexOf('\n')) >= 0;) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        let frame;
        try { frame = JSON.parse(line); } catch { continue; }
        if (frame?.type !== 'control_response' || frame.response?.request_id !== REQUEST_ID) continue;
        if (frame.response.subtype !== 'success') return finish(new Error('usage_failed'));
        finish(null, frame.response.response);
      }
    });
    if (usage) child.stdin.write(`${JSON.stringify(REQUEST)}\n`);
    else child.stdin.end();
  });
}

function quotaWindow(id, label, value, field = 'utilization') {
  const used = value?.[field];
  if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 || used > 100) return null;
  const reset = typeof value.resets_at === 'string' ? Date.parse(value.resets_at) : NaN;
  return { id, label, usedPercent: used, resetsAt: Number.isFinite(reset) ? reset : null };
}

export function claudeWindows(payload) {
  if (payload?.rate_limits_available !== true || !payload.rate_limits) throw new Error('usage_missing');
  const limits = payload.rate_limits;
  const windows = [
    quotaWindow('five_hour', '5 小时', limits.five_hour),
    quotaWindow('seven_day', '7 天 · 全部模型', limits.seven_day),
  ].filter(Boolean);
  if (!windows.length) throw new Error('usage_schema');
  const families = new Map();
  for (const [key, value] of Object.entries(limits)) {
    if (!/^seven_day_[a-z0-9_-]+$/.test(key)) continue;
    const family = key.slice('seven_day_'.length);
    const window = quotaWindow(`weekly_${family}`, `7 天 · ${family}`, value);
    if (window) families.set(family, window);
  }
  for (const limit of Array.isArray(limits.limits) ? limits.limits : []) {
    if (limit?.kind !== 'weekly_scoped') continue;
    const raw = limit.scope?.model?.display_name ?? limit.scope?.model?.id;
    if (typeof raw !== 'string' || raw.length > 80) continue;
    const family = raw.toLowerCase().match(/(?:opus|sonnet|haiku|fable)/)?.[0] ?? raw;
    const window = quotaWindow(`weekly_${family}`, `7 天 · ${family}`, limit, 'percent');
    if (window) families.set(family, window);
  }
  return [...windows, ...families.values()];
}

function identity(status, env) {
  if (!status?.loggedIn || status.authMethod !== 'claude.ai') throw new Error('not_subscription');
  if (typeof status.email !== 'string' || typeof status.orgId !== 'string') throw new Error('identity_missing');
  return accountKey('claude', env.CLAUDE_CONFIG_DIR ?? '', status.email, status.orgId);
}

function queryFailure(error) {
  switch (error?.message) {
    case 'usage_missing': return ['quota_unavailable', 'CLI 暂未返回额度。'];
    case 'cli_timeout': return ['timeout', '额度查询超时。'];
    case 'usage_schema': case 'cli_schema': return ['invalid_response', 'CLI 额度格式不兼容。'];
    case 'cli_missing': return ['cli_unavailable', '无法启动 Claude CLI。'];
    default: return ['query_failed', '额度查询失败。'];
  }
}

export function createClaudeReader({ env: input = process.env, run = runClaude, now = Date.now } = {}) {
  let previous, currentId, failures = 0, retryAt = null, queryError = '', notice = '';
  const reset = () => {
    previous = undefined;
    currentId = undefined;
    failures = 0;
    retryAt = null;
    queryError = '';
    notice = '';
  };
  const account = (status, windows) => ({
    id: currentId, label: maskedEmail(status.email) || 'Claude 订阅',
    plan: planName(status.subscriptionType),
    status: windows ? 'live' : previous ? 'stale' : 'unavailable',
    notice, queryError, retryAt, blocked: false,
    observedAt: windows ? now() : previous?.observedAt ?? null,
    windows: windows ?? previous?.windows ?? [],
  });
  return async function readClaude(signal) {
    if (signal?.aborted) throw signal.reason;
    let env;
    try { env = claudeEnvironment(input); }
    catch { return provider('claude', [], '检测到 API key 或后端覆盖；已停止订阅查询，避免账户混淆。'); }
    const cwd = await mkdtemp(join(tmpdir(), 'pi-quota-hud-'));
    try {
      const options = { env, cwd, signal };
      const before = await run(['auth', 'status', '--json'], { ...options, timeoutMs: 12_000 });
      const id = identity(before, env);
      if (id !== currentId) { reset(); currentId = id; }
      // Still check the login locally on every refresh. Never lend another
      // account the previous observation or its cooldown.
      if (retryAt !== null && now() < retryAt) return provider('claude', [account(before)]);
      let windows, failure;
      try {
        windows = claudeWindows(await run(USAGE_ARGS, { ...options, usage: true }));
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        failure = queryFailure(error);
      }
      const after = await run(['auth', 'status', '--json'], { ...options, timeoutMs: 12_000 });
      if (id !== identity(after, env)) {
        reset();
        return provider('claude', [], '查询期间 Claude 登录已变化，请刷新。');
      }
      if (failure) {
        failures = Math.min(failures + 1, 4);
        // get_usage omits the upstream status and Retry-After. Missing quota
        // alone is NOT proof of 429. Use conservative local failure backoff.
        retryAt = now() + Math.min(300_000 * 2 ** (failures - 1), 1800_000);
        [queryError, notice] = failure;
      } else {
        failures = 0;
        retryAt = null;
        queryError = '';
        notice = '';
      }
      const result = account(after, windows);
      if (windows) previous = result;
      return provider('claude', [result]);
    } catch {
      if (signal?.aborted) throw signal.reason;
      reset();
      return provider('claude', [], '无法确认 Claude 订阅登录。请检查 claude auth status 和插件环境变量。');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  };
}

export { createClaudeReader as createReader };
