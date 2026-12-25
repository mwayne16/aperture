import { onConnected } from '../data/useRetryOnReconnect';
import { useAlertStore } from '../features/alerts/alertStore';
import { syncTriggers } from '../features/notifications/missedTriggers';
import { useWatchlistStore } from '../features/watchlists/watchlistStore';

/**
 * Loads the watchlist, alerts and trigger history, and loads them again after every reconnect, because
 * changes made meanwhile (another window, an alert that fired) are not re-sent. Returns a function that
 * stops the reloading.
 */
export function startServerSync(): () => void {
  const load = (force: boolean) => {
    void useWatchlistStore.getState().load({ force });
    void useAlertStore.getState().load({ force });
    void syncTriggers();
  };
  let connectedBefore = false;
  load(false);
  return onConnected(() => {
    // ** The first connection follows the load above, which only needs repeating if it ran into no server.
    const failed = [useWatchlistStore, useAlertStore].some((store) => store.getState().status === 'error');
    if (connectedBefore || failed) load(true);
    connectedBefore = true;
  });
}
