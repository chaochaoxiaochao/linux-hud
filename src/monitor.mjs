import { provider, lowQuotaAlerts } from './model.mjs';

export function createMonitor(readers, publish, {
  now = Date.now, pollSeconds = 120, alertPercent = 90, minRefreshMs = 10_000,
  readerTimeoutMs = 60_000, notifications = true,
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
      const attempt = new AbortController();
      const signal = AbortSignal.any([controller.signal, attempt.signal]);
      let settled = false, timer, onStop;
      const promise = new Promise(resolve => {
        const settle = (ok, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (onStop) controller.signal.removeEventListener('abort', onStop);
          inFlight.delete(id);
          if (!controller.signal.aborted) {
            const result = ok ? value
              : empty(id, value?.message === 'reader_timeout' ? '额度查询超时，请刷新。' : '额度读取失败，请刷新。');
            const idx = snapshot.providers.findIndex(p => p.id === id);
            snapshot.providers[idx] = { ...result, refreshing: false };
            syncRefreshing();
            snapshot.updatedAt = now();
            emit();
          }
          resolve();
        };
        if (controller.signal.aborted) return settle(false, controller.signal.reason);
        onStop = () => settle(false, controller.signal.reason);
        controller.signal.addEventListener('abort', onStop, { once: true });
        if (Number.isFinite(readerTimeoutMs) && readerTimeoutMs > 0) {
          timer = setTimeout(() => {
            const error = new Error('reader_timeout');
            attempt.abort(error);
            settle(false, error);
          }, readerTimeoutMs);
          timer.unref?.();
        }
        let work;
        try { work = Promise.resolve(readers[id](signal)); }
        catch (error) { return settle(false, error); }
        work.then(value => settle(true, value), error => settle(false, error));
      });
      if (!settled) inFlight.set(id, promise);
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
      const existing = [], toStart = [];
      for (const id of Object.keys(readers)) {
        if (inFlight.has(id)) existing.push(inFlight.get(id));
        else if (!controller.signal.aborted && now() - (lastStart.get(id) ?? -Infinity) >= minRefreshMs)
          toStart.push(id);
      }
      if (!toStart.length) return fullActive ?? (existing.length ? Promise.all(existing).then(() => {}) : Promise.resolve());
      const promises = [...existing, ...launch(toStart)];
      const batch = Promise.all(promises).then(() => {});
      fullActive = batch;
      batch.finally(() => { if (fullActive === batch) fullActive = undefined; });
      return batch;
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
