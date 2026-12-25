import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConnectionState } from '../data/realtime';
import { ApiError } from '../data/api';
import { INITIAL_CONNECTION, useConnectionStore } from '../data/connectionStore';
import { api } from '../data/dataLayer';
import { useAlertStore } from '../features/alerts/alertStore';
import { useWatchlistStore } from '../features/watchlists/watchlistStore';
import { startServerSync } from './serverSync';

const setState = (state: ConnectionState) => {
  useConnectionStore.getState().setConnection({ ...INITIAL_CONNECTION, state });
};
const offline = () => new ApiError('UNAVAILABLE', "Can't reach the Aperture server.", 503);

let stop: () => void;

beforeEach(() => {
  setState('connecting');
  useAlertStore.setState(useAlertStore.getInitialState(), true);
  useWatchlistStore.setState(useWatchlistStore.getInitialState(), true);
});

afterEach(() => {
  stop();
  setState('disconnected');
});

it('loads once at startup and again after every reconnect', async () => {
  const listAlerts = vi.spyOn(api, 'listAlerts');
  const getWatchlist = vi.spyOn(api, 'getWatchlist');
  const listEvents = vi.spyOn(api, 'listAlertEvents');
  stop = startServerSync();
  await vi.waitFor(() => {
    expect(useAlertStore.getState().status).toBe('ready');
    expect(useWatchlistStore.getState().status).toBe('ready');
  });
  setState('connected');
  expect(listAlerts).toHaveBeenCalledTimes(1);

  setState('reconnecting');
  setState('connected');
  await vi.waitFor(() => {
    expect(listAlerts).toHaveBeenCalledTimes(2);
  });
  expect(getWatchlist).toHaveBeenCalledTimes(2);
  expect(listEvents).toHaveBeenCalledTimes(2);
});

it('loads again on the first connection when the app started before the server', async () => {
  vi.spyOn(api, 'listAlerts').mockRejectedValueOnce(offline());
  stop = startServerSync();
  await vi.waitFor(() => {
    expect(useAlertStore.getState().status).toBe('error');
  });
  setState('connected');
  await vi.waitFor(() => {
    expect(useAlertStore.getState().status).toBe('ready');
  });
});
