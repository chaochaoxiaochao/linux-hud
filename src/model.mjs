import { createHash } from 'node:crypto';

export const accountKey = (...parts) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 20);

export function maskedEmail(email) {
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email)) return '';
  const [name, domain] = email.split('@');
  return `${name.slice(0, 2)}•••@${domain}`.slice(0, 100);
}

export function planName(plan) {
  return typeof plan === 'string' && /^[a-z0-9_-]{1,32}$/i.test(plan) ? plan : '';
}

export function codexWindows(usage) {
  return [['primary', '主窗口'], ['secondary', '次窗口']].flatMap(([id, fallback]) => {
    const w = usage?.[id];
    if (!w || !Number.isFinite(w.usedPercent)) return [];
    const seconds = w.windowSeconds;
    const label = seconds > 0 && seconds % 86400 === 0 ? `${seconds / 86400} 天`
      : seconds > 0 && seconds % 3600 === 0 ? `${seconds / 3600} 小时` : fallback;
    return [{
      id, label, usedPercent: w.usedPercent,
      resetsAt: Number.isFinite(w.resetAtMs) ? w.resetAtMs : null,
    }];
  });
}

export function provider(id, accounts = [], message = '') {
  return {
    id, title: id === 'codex' ? 'Codex' : 'Claude',
    subtitle: id === 'codex' ? 'ChatGPT · pi 账号池' : 'Pro / Max · pi-claude-code',
    accounts, message,
  };
}

// Notifications use only fresh observations. The same account/window/reset
// alerts once per process, even if repeated manual refreshes cross a threshold.
export function lowQuotaAlerts(snapshot, seen, threshold = 90, now = Date.now()) {
  if (snapshot.mode !== 'live') return [];
  const alerts = [];
  for (const p of snapshot.providers) for (const a of p.accounts) {
    if (a.status !== 'live' || !a.observedAt || now - a.observedAt > 300_000) continue;
    for (const w of a.windows) {
      if (w.usedPercent < threshold || (w.resetsAt !== null && w.resetsAt <= now)) continue;
      const key = `${p.id}/${a.id}/${w.id}/${w.resetsAt ?? 'unknown'}`;
      if (seen.has(key)) continue;
      seen.add(key);
      alerts.push({ title: `${p.title} 额度提醒`, body: `${a.label} · ${w.label}剩余 ${Math.round(100 - w.usedPercent)}%` });
    }
  }
  return alerts;
}
