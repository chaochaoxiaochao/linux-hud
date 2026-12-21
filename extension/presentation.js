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
  function availability(account, now = Date.now()) {
    if (!account || stale(account, now) || account.windows.some(w => state(account, w, now) === 'stale'))
      return { state: 'unknown', label: '未知' };
    if (account.blocked) return { state: 'unavailable', label: '不可用' };
    if (!account.windows.length) return { state: 'unknown', label: '未知' };
    return peak(account) >= 100
      ? { state: 'unavailable', label: '不可用' } : { state: 'available', label: '可用' };
  }
  function alias(account, provider) {
    return account.label.match(/^#\d+/)?.[0] || provider.accountAlias;
  }
  function queryNotice(account, now = Date.now()) {
    if (!Number.isFinite(account.retryAt)) return account.notice || '';
    const date = new Date(account.retryAt);
    const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    return `${account.notice || '额度查询失败。'} ${
      account.retryAt > now ? `暂停额度查询，最早 ${clock} 自动重试。` : '等待下一轮自动重试。'}`;
  }
  function select(provider, prefs = defaults, now = Date.now()) {
    if (prefs.chipMode === 'best') {
      const available = provider.accounts.filter(a => availability(a, now).state === 'available');
      return available.sort((a, b) => peak(a) - peak(b))[0] || null;
    }
    return provider.accounts.find(a => a.lastUsed) ||
      provider.accounts.find(a => a.preferred) || provider.accounts[0] || null;
  }
  function beijingParts(time) {
    const date = new Date(time + 8 * 3600000);
    return {
      month: date.getUTCMonth() + 1, day: date.getUTCDate(),
      hour: date.getUTCHours(), minute: date.getUTCMinutes(),
    };
  }
  function reset(time, now = Date.now(), compact = false) {
    if (time === null || !Number.isFinite(time)) return compact ? '—' : '重置时间未知';
    if (time <= now) return compact ? '待刷新' : '重置时间已过，待刷新';
    const date = beijingParts(time), today = beijingParts(now);
    const pad = value => String(value).padStart(2, '0');
    const clock = `${pad(date.hour)}:${pad(date.minute)}`;
    const value = date.month === today.month && date.day === today.day
      ? clock : `${pad(date.month)}-${pad(date.day)} ${clock}`;
    return `${value}${compact ? '' : ' '}重置${compact ? '' : '（北京时间）'}`;
  }
  function shortWindow(label) {
    if (label.startsWith('5 小时')) return '5h';
    if (label.startsWith('7 天')) return '周';
    const parts = label.split(/\s*\/\s*/);
    if (parts.length !== 2) return label;
    const period = /^Weekly Limit$/i.test(parts[1]) ? '周'
      : /^Five Hour Limit$/i.test(parts[1]) ? '5h' : '';
    if (!period) return label;
    const scope = parts[0].replace(/\s+models?$/i, '').replace(/\s+and\s+/ig, '/');
    return `${scope} ${period}`;
  }
  function metric(account, window, prefs = defaults, now = Date.now()) {
    const status = state(account, window, now);
    const value = prefs.displayMode === 'remaining' ? 100 - window.usedPercent : window.usedPercent;
    const direction = prefs.displayMode === 'remaining' ? '剩余' : '已用';
    return {
      id: window.id, label: window.label, value, percent: `${Math.round(value)}%`,
      short: shortWindow(window.label),
      state: status, caption: `${status === 'stale' ? '上次' : ''}${direction}`,
      reset: reset(window.resetsAt, now),
      compactReset: reset(window.resetsAt, now, true),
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
    const allUnavailable = provider.accounts.length > 0 &&
      provider.accounts.every(a => availability(a, now).state === 'unavailable');
    return {
      shown,
      availability: availability(shown || (allUnavailable ? provider.accounts[0] : null), now),
      alias: recoverAt ? '全部用满' : shown ? alias(shown, provider) : '暂无可用数据',
      metrics: shown ? shown.windows.slice(0, 2).map(w => metric(shown, w, prefs, now)) : [],
      reset: recoverAt ? `${reset(recoverAt, now, true)}恢复`
        : shown?.windows.length ? metric(shown, shown.windows[0], prefs, now).compactReset : '—',
      dots: provider.accounts.map(a => ({
        id: a.id, selected: a.id === shown?.id,
        state: availability(a, now).state,
      })),
    };
  }
  function accountBadge(account, provider) {
    if (provider.accountBadge) return provider.accountBadge;
    if (account.lastUsed) return '最近使用';
    if (account.preferred) return '首选';
    return '';
  }
  return { defaults, stale, state, peak, availability, alias, queryNotice, select, reset, metric, recovery, chip, accountBadge };
})();
