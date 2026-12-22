import { provider, lowQuotaAlerts } from './model.mjs';

export function createMonitor(readers, publish, {
  now = Date.now, pollSeconds = 120, alertPercent = 90, minRefreshMs = 10_000, notifications = true,
} = {}) {
  const controller = new AbortController();
  const seen = new Set();
  const empty = (id, message) => readers[id].source
    ? { ...readers[id].source, accounts: [], message, refreshing: false }
    : { ...provider(id, [], message), refreshing: false };
  const inFlight = new Map();
  const lastStart = new Map();
  let fullActive;
  const snapshot = {
    mode: 'live', refreshing: false, updatedAt: null, pollSeconds, alertPercent,
    notificationsEnabled: notifications,
    providers: Object.keys(readers).map(id => empty(id, '正在连接额度源…')),
  };
  const syncRefreshing = () => {
    snapshot.refreshing = snapshot.providers.some(p => p.refreshing);
  };
  const emit = () => publish({
    ...structuredClone(snapshot),
    alerts: snapshot.notificationsEnabled ? lowQuotaAlerts(snapshot, seen, alertPercent, now()) : [],
  });
  function launch(ids) {
    const startedAt = now();
    for (const id of ids) {
      lastStart.set(id, startedAt);
      const idx = snapshot.providers.findIndex(p => p.id === id);
      snapshot.providers[idx] = { ...snapshot.providers[idx], refreshing: true };
    }
    syncRefreshing();
    emit();
    return ids.map(id => {
      const promise = (async () => {
        let result;
        try { result = await readers[id](controller.signal); }
        catch { result = empty(id, '额度读取失败，请刷新。'); }
        if (controller.signal.aborted) return;
        const idx = snapshot.providers.findIndex(p => p.id === id);
        snapshot.providers[idx] = { ...result, refreshing: false };
        syncRefreshing();
        snapshot.updatedAt = now();
        emit();
      })().finally(() => { inFlight.delete(id); });
      inFlight.set(id, promise);
      return promise;
    });
  }
  return {
    refresh(targetId) {
      if (targetId !== undefined) {
        if (!Object.hasOwn(readers, targetId)) return Promise.resolve();
        if (inFlight.has(targetId)) return inFlight.get(targetId);
        if (controller.signal.aborted || now() - (lastStart.get(targetId) ?? -Infinity) < minRefreshMs)
          return Promise.resolve();
        return launch([targetId])[0];
      }
      if (fullActive) return fullActive;
      const existing = [], toStart = [];
      for (const id of Object.keys(readers)) {
        if (inFlight.has(id)) existing.push(inFlight.get(id));
        else if (!controller.signal.aborted && now() - (lastStart.get(id) ?? -Infinity) >= minRefreshMs)
          toStart.push(id);
      }
      if (!existing.length && !toStart.length) return Promise.resolve();
      const promises = [...existing, ...(toStart.length ? launch(toStart) : [])];
      fullActive = Promise.all(promises).then(() => {}).finally(() => { fullActive = undefined; });
      return fullActive;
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
