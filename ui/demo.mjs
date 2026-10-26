export function demoSnapshot(now = Date.now()) {
  const window = (id, label, usedPercent, hours) => ({ id, label, usedPercent, resetsAt: now + hours * 3600_000 });
  return {
    mode: 'demo', refreshing: false, updatedAt: now, pollSeconds: 120,
    alertPercent: 90, notificationsEnabled: true, alerts: [],
    providers: [
      { id: 'codex', title: 'Codex', subtitle: 'ChatGPT · pi 账号池', message: '', accounts: [
        { id: 'demo-codex-1', label: '#1 · de•••@example.com', plan: 'plus', preferred: true, lastUsed: true,
          status: 'live', notice: '', observedAt: now, blocked: false,
          windows: [window('primary', '5 小时', 36, 2), window('secondary', '7 天', 64, 51)] },
        { id: 'demo-codex-2', label: '#2 · wo•••@example.com', plan: 'pro', preferred: false, lastUsed: false,
          status: 'live', notice: '', observedAt: now, blocked: false,
          windows: [window('primary', '5 小时', 18, 4), window('secondary', '7 天', 92, 20)] },
      ] },
      { id: 'claude', title: 'Claude', subtitle: 'Pro / Max · pi-claude-code', message: '', accounts: [
        { id: 'demo-claude', label: 'st•••@example.com', plan: 'pro',
          status: 'live', notice: '', observedAt: now, blocked: false,
          windows: [window('five_hour', '5 小时', 40, 3), window('seven_day', '7 天 · 全部模型', 54, 23)] },
      ] },
    ],
  };
}
