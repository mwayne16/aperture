/**
 * Wires the data layer: the `api` and `realtime` singletons and the store plumbing. UI code imports
 * hooks and types from their own modules (quoteStore, connectionStore, simulationStore, api, realtime).
 */
import { desktopBridge } from '../app/desktopBridge';
import type { MarketApi } from './api';
import type { Backend } from './backend';
import { useConnectionStore } from './connectionStore';
import { SIMULATED } from './dataSource';
import { createLiveBackend } from './live/liveBackend';
import { createSimulatedBackend } from './mock/simulatedBackend';
import { useQuoteStore } from './quoteStore';
import type { RealtimeClient } from './realtime';

/** Where the server listens unless the desktop app was told otherwise. */
const DEFAULT_SERVER_URL = 'http://127.0.0.1:4100';

const backend: Backend = SIMULATED
  ? createSimulatedBackend()
  : createLiveBackend(desktopBridge()?.serverUrl ?? DEFAULT_SERVER_URL);

/** Singleton API client. */
export const api: MarketApi = backend.api;
/** Singleton realtime client. */
export const realtime: RealtimeClient = backend.realtime;

let stopWiring: (() => void) | null = null;
let users = 0;

function wire(): () => void {
  const offQuotes = realtime.onQuotes((quotes) => {
    useQuoteStore.getState().applyBatch(quotes);
  });
  const offConnection = realtime.onConnection((info) => {
    useConnectionStore.getState().setConnection(info);
  });
  useConnectionStore.getState().setConnection(realtime.getConnection());
  realtime.connect();
  return () => {
    realtime.disconnect();
    offQuotes();
    offConnection();
    useConnectionStore.getState().setConnection(realtime.getConnection());
  };
}

/**
 * Connects the realtime client and pipes quotes and connection info into the stores.
 * Idempotent: extra calls never add a second wiring. Each call returns its own teardown (safe to call
 * twice); the wiring stops when every caller has torn down, which suits React StrictMode, HMR and tests.
 */
export function startDataLayer(): () => void {
  users += 1;
  stopWiring ??= wire();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    users -= 1;
    if (users === 0 && stopWiring) {
      const stop = stopWiring;
      stopWiring = null;
      stop();
    }
  };
}

/** Demo only: wipes the saved watchlist and alerts and restores the seeded ones. */
export function resetDemoData(): Promise<void> {
  backend.reset();
  return Promise.resolve();
}
