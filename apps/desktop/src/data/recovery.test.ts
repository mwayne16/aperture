import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { INITIAL_CONNECTION, useConnectionStore } from './connectionStore';
import type { ConnectionInfo } from './realtime';
import { useRetryOnRecovery } from './recovery';

const report = (change: Partial<ConnectionInfo>) => {
  const { connection, setConnection } = useConnectionStore.getState();
  setConnection({ ...connection, ...change });
};
const PROVIDER_DOWN = "Some prices can't be refreshed. Alpaca could not be reached.";

beforeEach(() => {
  useConnectionStore.getState().setConnection({ ...INITIAL_CONNECTION, state: 'connected' });
});

afterEach(() => {
  useConnectionStore.getState().setConnection(INITIAL_CONNECTION);
});

it('retries a failed request once the server is back', () => {
  const retry = vi.fn();
  renderHook(() => {
    useRetryOnRecovery(true, retry);
  });
  report({ state: 'reconnecting' });
  expect(retry).not.toHaveBeenCalled();
  report({ state: 'connected' });
  expect(retry).toHaveBeenCalledOnce();
});

it('retries a failed request once the server says its market data works again', () => {
  report({ error: PROVIDER_DOWN });
  const retry = vi.fn();
  renderHook(() => {
    useRetryOnRecovery(true, retry);
  });
  report({ lastMessageAt: 1 });
  expect(retry).not.toHaveBeenCalled();
  report({ error: null });
  expect(retry).toHaveBeenCalledOnce();
});

it('leaves a request that worked alone', () => {
  const retry = vi.fn();
  renderHook(() => {
    useRetryOnRecovery(false, retry);
  });
  report({ state: 'reconnecting', error: PROVIDER_DOWN });
  report({ state: 'connected', error: null });
  expect(retry).not.toHaveBeenCalled();
});
