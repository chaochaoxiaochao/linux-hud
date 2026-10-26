import { provider, lowQuotaAlerts } from './model.mjs';

export function createMonitor(readers, publish, {
  now = Date.now, pollSeconds = 120, alertPercent = 90, minRefreshMs = 10_000, notifications = true,
} = {}) {
  const controller = new AbortController();
  const seen = new Set();
  const empty = (id, message) => readers[id].source
    ? { ...readers[id].source, accounts: [], message } : provider(id, [], message);
  let active, lastStart = -Infinity;
  const snapshot = {
    mode: 'live', refreshing: false, updatedAt: null, pollSeconds, alertPercent,
    notificationsEnabled: notifications,
    providers: Object.keys(readers).map(id => empty(id, '正在连接额度源…')),
  };
  const emit = () => publish({
    ...structuredClone(snapshot),
    alerts: snapshot.notificationsEnabled ? lowQuotaAlerts(snapshot, seen, alertPercent, now()) : [],
  });
  return {
    refresh() {
      if (active) return active;
      if (controller.signal.aborted || now() - lastStart < minRefreshMs) return Promise.resolve();
      lastStart = now();
      snapshot.refreshing = true;
      emit();
      active = Promise.all(Object.entries(readers).map(async ([id, read]) => {
        let result;
        try { result = await read(controller.signal); }
        catch { result = empty(id, '额度读取失败，请刷新。'); }
        if (controller.signal.aborted) return;
        snapshot.providers[snapshot.providers.findIndex(p => p.id === id)] = result;
        emit();
      })).then(() => {
        if (controller.signal.aborted) return;
        snapshot.refreshing = false;
        snapshot.updatedAt = now();
        emit();
      }).finally(() => { active = undefined; });
      return active;
    },
    setNotifications(enabled) {
      if (snapshot.notificationsEnabled === enabled) return;
      snapshot.notificationsEnabled = enabled;
      if (enabled) seen.clear();
      emit();
    },
    setPollSeconds(seconds) {
      snapshot.pollSeconds = seconds;
      emit();
    },
    stop() { controller.abort(); },
  };
}
