import { useEffect } from 'react';
import { useConnectionStore } from './connectionStore';

/**
 * Calls `listener` whenever the connection to the server is made, including the first time. Returns a
 * function that removes it.
 */
export function onConnected(listener: () => void): () => void {
  return useConnectionStore.subscribe(({ connection }, previous) => {
    if (connection.state === 'connected' && previous.connection.state !== 'connected') listener();
  });
}

/**
 * Retries a failed request when it may work again, so pages recover without a click: once the server is
 * reachable, or once it reports a change in its market data, such as its provider coming back.
 */
export function useRetryOnRecovery(failed: boolean, retry: () => void): void {
  useEffect(() => {
    if (!failed) return;
    return useConnectionStore.subscribe(({ connection }, { connection: previous }) => {
      if (connection.state !== 'connected') return;
      if (previous.state !== 'connected' || connection.error !== previous.error) retry();
    });
  }, [failed, retry]);
}
