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

/** Retries a failed request once the server is reachable again, so pages recover without a click. */
export function useRetryOnReconnect(failed: boolean, retry: () => void): void {
  useEffect(() => (failed ? onConnected(retry) : undefined), [failed, retry]);
}
