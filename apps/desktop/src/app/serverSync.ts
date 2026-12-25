import { useConnectionStore } from '../data/connectionStore';
import { onConnected } from '../data/recovery';
import { useAlertStore } from '../features/alerts/alertStore';
import { syncTriggers } from '../features/notifications/missedTriggers';
import { useWatchlistStore } from '../features/watchlists/watchlistStore';

/** How often a failed load is tried again while the server is connected, e.g. until its database is back. */
export const RETRY_INTERVAL_MS = 10_000;

/**
 * Loads the watchlist, alerts and trigger history, and loads them again after every reconnect, because
 * changes made meanwhile (another window, an alert that fired) are not re-sent. Failed loads are tried again
 * until they work. Returns a function that stops all of it.
 */
export function startServerSync(): () => void {
  const stores = [useWatchlistStore, useAlertStore];
  let triggersFailed = false;
  const loadTriggers = async () => {
    triggersFailed = !(await syncTriggers());
  };

  for (const store of stores) void store.getState().load();
  void loadTriggers();

  let connectedBefore = false;
  const stopReloading = onConnected(() => {
    // ** The first connection follows the loads above, which only need repeating if they ran into no server.
    for (const store of stores) {
      if (connectedBefore || store.getState().status === 'error')
        void store.getState().load({ force: true, quiet: true });
    }
    if (connectedBefore || triggersFailed) void loadTriggers();
    connectedBefore = true;
  });

  const retries = setInterval(() => {
    if (useConnectionStore.getState().connection.state !== 'connected') return;
    for (const store of stores) {
      if (store.getState().status === 'error') void store.getState().load({ quiet: true });
    }
    if (triggersFailed) void loadTriggers();
  }, RETRY_INTERVAL_MS);

  return () => {
    stopReloading();
    clearInterval(retries);
  };
}
