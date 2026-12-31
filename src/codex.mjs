import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  readAuthEntries, readPoolState, poolSnapshotFromEntries,
  accountIdOf, accountProfileOf, fetchAccountUsage, storedUsage,
} from './pool.mjs';
import { accountKey, maskedEmail, planName, codexWindows, provider } from './model.mjs';

function accountsFrom(entries) {
  const main = entries['openai-codex'];
  const snapshot = poolSnapshotFromEntries(entries);
  if (main?.piOpenAIAccountPool && !snapshot.enabled) throw new Error('invalid_pool');
  if (snapshot.enabled) {
    const seen = new Set();
    return snapshot.accounts.sort((a, b) => a.ordinal - b.ordinal).map(a => {
      // Membership references own the storage key, including migrated entries.
      // Verify the credential's identity below, not a guessed key derivation.
      if (!a.key.startsWith('pi-openai-account-pool/') || seen.has(a.id)) throw new Error('invalid_pool');
      seen.add(a.id);
      return a;
    });
  }
  if (!main) return [];
  const id = accountIdOf(main);
  if (!id || main.type !== 'oauth') throw new Error('invalid_login');
  return [{ id, key: 'openai-codex', ordinal: 1, generation: 0, ...accountProfileOf(main) }];
}

function fingerprint(accounts, entries) {
  return accountKey(accounts.map(a => [a.id, a.key, a.generation, entries[a.key]?.access]));
}

const isPercent = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;

async function validateResponse(response) {
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    return response;
  }
  // Upstream 0.1.7 clamps invalid percentages. Validate the bounded raw body
  // before reusing its transport/normalization so -1 can never become live 0%.
  if (!response.body) throw new Error('empty_usage');
  const reader = response.body.getReader();
  const bytes = new Uint8Array(256 * 1024);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > bytes.length) throw new Error('usage_too_large');
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const text = new TextDecoder().decode(bytes.subarray(0, size));
  const raw = JSON.parse(text);
  for (const key of ['primary_window', 'secondary_window']) {
    const window = raw?.rate_limit?.[key];
    if (!window || typeof window !== 'object') continue;
    for (const field of ['used_percent', 'usedPercent']) {
      if (Object.hasOwn(window, field) && !isPercent(window[field])) throw new Error('invalid_percentage');
    }
  }
  return new Response(text, { status: response.status });
}

function priorUsage(cached, record, now) {
  const raw = record?.usage;
  const invalid = ['primary', 'secondary'].some(key => raw?.[key] && !isPercent(raw[key].usedPercent));
  return [cached, invalid ? undefined : storedUsage(record)]
    .filter(value => value && Number.isFinite(value.observedAtMs) && value.observedAtMs <= now)
    .sort((a, b) => b.observedAtMs - a.observedAtMs)[0];
}

function fetchWithDeadline(run, { signal, timeoutMs }) {
  const attempt = new AbortController();
  const combined = signal ? AbortSignal.any([signal, attempt.signal]) : attempt.signal;
  let work;
  try { work = Promise.resolve(run(combined)); }
  catch (error) { work = Promise.reject(error); }
  if (!(Number.isFinite(timeoutMs) && timeoutMs > 0)) return work;
  work.catch(() => {});
  let timer, onAbort;
  return Promise.race([
    work,
    new Promise((_, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      onAbort = () => reject(signal.reason);
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        const error = new Error('usage_timeout');
        attempt.abort(error);
        reject(error);
      }, timeoutMs);
      timer.unref?.();
    }),
  ]).finally(() => {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  });
}

export function createCodexReader({
  env = process.env, agentDir = env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'),
  fetch = globalThis.fetch, now = Date.now, timeoutMs = 10_000,
} = {}) {
  const cached = new Map();
  const authPath = join(agentDir, 'auth.json');
  const statePath = join(agentDir, 'openai-account-pool', 'state.json');
  return async function readCodex(signal) {
    let entries, state, accounts;
    try {
      [entries, state] = await Promise.all([readAuthEntries(authPath), readPoolState(statePath)]);
      accounts = accountsFrom(entries);
    } catch {
      return provider('codex', [], '无法读取 pi 账号配置。请检查 auth.json 和账号池状态。');
    }
    if (!accounts.length) return provider('codex', [], '未找到 Codex 登录。请在 pi 中运行 /codex_pool。');
    const result = [];
    for (const a of accounts) {
      const credential = entries[a.key];
      const record = state.accounts[a.id];
      // Observations belong to the account, not a particular credential.
      let usage = priorUsage(cached.get(a.id), record, now());
      let status = 'stale', notice = '';
      if (!credential || accountIdOf(credential) !== a.id) {
        usage = undefined;
        notice = '账号凭据缺失或不匹配，请在 pi 中重新登录。';
      } else if (record?.authInvalidGeneration === a.generation) {
        notice = '账号池已标记授权失效，请在 pi 中重新登录。';
      } else if (!Number.isFinite(credential.expires) || credential.expires <= now()) {
        notice = '登录令牌已过期，请在 pi 中运行 /codex_pool status 刷新。';
      } else {
        try {
          usage = await fetchWithDeadline(accountSignal => fetchAccountUsage({
            credential, accountId: a.id, now, signal: accountSignal, timeoutMs,
            // Never forward account authorization through a redirect.
            fetch: async (url, options) => validateResponse(await fetch(url, { ...options, redirect: 'error' })),
          }), { signal, timeoutMs: timeoutMs + Math.min(2_000, timeoutMs) });
          status = 'live';
        } catch {
          if (signal?.aborted) throw signal.reason;
          notice = '额度查询失败，请检查网络或在 pi 中刷新登录。';
        }
      }
      if (usage) cached.set(a.id, usage);
      const windows = codexWindows(usage);
      result.push({
        id: accountKey('codex', a.id), label: `#${a.ordinal}${maskedEmail(a.email) ? ` · ${maskedEmail(a.email)}` : ''}`,
        plan: planName(usage?.plan ?? a.plan),
        preferred: state.preferredAccountId === a.id,
        // This is a machine-wide historical fact, not this Pi session's account.
        lastUsed: state.currentAccountId === a.id,
        status: usage ? status : 'unavailable',
        notice: notice || (!windows.length ? '服务商未返回额度百分比。' : ''),
        blocked: usage?.allowed === false || usage?.limitReached === true,
        observedAt: usage?.observedAtMs ?? null, windows,
      });
    }
    // Do not publish a response against an account removed/switched mid-query.
    try {
      const after = await readAuthEntries(authPath);
      if (fingerprint(accounts, entries) !== fingerprint(accountsFrom(after), after)) {
        return provider('codex', [], '查询期间账号配置已变化，请刷新。');
      }
    } catch {
      return provider('codex', [], '查询后无法确认账号身份，请刷新。');
    }
    const validKeys = new Set(accounts.map(a => a.id));
    for (const key of cached.keys()) if (!validKeys.has(key)) cached.delete(key);
    return provider('codex', result);
  };
}

export { createCodexReader as createReader };
