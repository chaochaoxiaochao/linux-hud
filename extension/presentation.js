// Shared by GNOME 42 (legacy GJS), the browser preview, and Node tests.
// No platform APIs or credential access belong in this module.
var Presentation = (() => {
  const defaults = {
    chipMode: 'recent', displayMode: 'used', showReset: true, showDots: true,
    hover: true, hoverDelay: 120, pollSeconds: 120, notifications: true,
  };
  function stale(account, now = Date.now()) {
    return account.status !== 'live' || !account.observedAt || now - account.observedAt > 300000;
  }
  function state(account, window, now = Date.now()) {
    if (stale(account, now) || (window.resetsAt !== null && window.resetsAt <= now)) return 'stale';
    return window.usedPercent >= 90 ? 'danger' : window.usedPercent >= 70 ? 'warning' : 'healthy';
  }
  function peak(account) {
    return account.windows.length ? Math.max(...account.windows.map(w => w.usedPercent)) : null;
  }
  function alias(account, providerId) {
    return account.label.match(/^#\d+/)?.[0] || (providerId === 'claude' ? '当前登录' : '账号');
  }
  function select(provider, prefs = defaults, now = Date.now()) {
    if (prefs.chipMode === 'best') {
      const available = provider.accounts.filter(a => !a.blocked && a.windows.length &&
        a.windows.every(w => state(a, w, now) !== 'stale') && peak(a) < 100);
      return available.sort((a, b) => peak(a) - peak(b))[0] || null;
    }
    return provider.accounts.find(a => a.lastUsed) ||
      provider.accounts.find(a => a.preferred) || provider.accounts[0] || null;
  }
  function reset(time, now = Date.now(), compact = false) {
    if (time === null || !Number.isFinite(time)) return compact ? '—' : '重置时间未知';
    if (time <= now) return compact ? '待刷新' : '重置时间已过，待刷新';
    const mins = Math.max(1, Math.ceil((time - now) / 60000));
    const hours = Math.floor(mins / 60), days = Math.floor(hours / 24);
    const clock = `${hours}:${String(mins % 60).padStart(2, '0')}`;
    if (compact) return days ? `${days}天${hours % 24}h` : clock;
    return days ? `${days} 天 ${hours % 24} 小时后重置` : `${clock} 后重置`;
  }
  function metric(account, window, prefs = defaults, now = Date.now()) {
    const status = state(account, window, now);
    const value = prefs.displayMode === 'remaining' ? 100 - window.usedPercent : window.usedPercent;
    const direction = prefs.displayMode === 'remaining' ? '剩余' : '已用';
    return {
      id: window.id, label: window.label, value, percent: `${Math.round(value)}%`,
      short: window.label.startsWith('5 小时') ? '5h' : window.label.startsWith('7 天') ? '周' : window.label,
      state: status, caption: `${status === 'stale' ? '上次' : ''}${direction}`,
      reset: reset(window.resetsAt, now), compactReset: reset(window.resetsAt, now, true),
    };
  }
  // Each blocked account recovers only after every known exhausted window has
  // reset. Across accounts the earliest of those complete recovery times wins.
  function recovery(provider, now = Date.now()) {
    if (!provider.accounts.length) return null;
    const times = [];
    for (const a of provider.accounts) {
      if (stale(a, now) || !a.windows.length ||
          a.windows.some(w => state(a, w, now) === 'stale')) return null;
      const exhausted = a.windows.filter(w => w.usedPercent >= 100);
      if (!exhausted.length) return null; // blocked flags alone don't reveal a reset.
      if (exhausted.some(w => !w.resetsAt || w.resetsAt <= now)) return null;
      times.push(Math.max(...exhausted.map(w => w.resetsAt)));
    }
    return Math.min(...times);
  }
  function chip(provider, prefs = defaults, now = Date.now()) {
    const shown = select(provider, prefs, now);
    const recoverAt = recovery(provider, now);
    return {
      shown,
      alias: recoverAt ? '全部用满' : shown ? alias(shown, provider.id) : '暂无可用数据',
      metrics: shown ? shown.windows.slice(0, 2).map(w => metric(shown, w, prefs, now)) : [],
      reset: recoverAt ? `${reset(recoverAt, now, true)}恢复`
        : shown?.windows.length ? reset(shown.windows[0].resetsAt, now, true) : '—',
      dots: provider.accounts.map(a => ({
        id: a.id, selected: a.id === shown?.id,
        state: !a.windows.length || a.windows.some(w => state(a, w, now) === 'stale')
          ? 'stale' : a.blocked || peak(a) >= 90 ? 'danger' : peak(a) >= 70 ? 'warning' : 'healthy',
      })),
    };
  }
  function accountBadge(account, providerId) {
    if (providerId === 'claude') return '当前登录';
    if (account.lastUsed) return '最近使用';
    if (account.preferred) return '首选';
    return '';
  }
  return { defaults, stale, state, peak, alias, select, reset, metric, recovery, chip, accountBadge };
})();
