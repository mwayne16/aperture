import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ConnectionState } from '../data/realtime';
import { ApiError } from '../data/api';
import { INITIAL_CONNECTION, useConnectionStore } from '../data/connectionStore';
import { api, realtime } from '../data/dataLayer';
import { useAlertStore } from '../features/alerts/alertStore';
import { useWatchlistStore } from '../features/watchlists/watchlistStore';
import { RETRY_INTERVAL_MS, startServerSync } from './serverSync';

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

it('follows changes made in other windows', async () => {
  const onWatchlist = vi.spyOn(realtime, 'onWatchlist');
  const onAlertDeleted = vi.spyOn(realtime, 'onAlertDeleted');
  stop = startServerSync();
  await vi.waitFor(() => {
    expect(useAlertStore.getState().status).toBe('ready');
    expect(useWatchlistStore.getState().status).toBe('ready');
  });

  const updatedAt = new Date(Date.now() + 1_000).toISOString();
  onWatchlist.mock.calls[0]?.[0]({ symbols: ['JPM'], updatedAt });
  expect(useWatchlistStore.getState().watchlist?.symbols).toEqual(['JPM']);

  const ids = () => useAlertStore.getState().alerts.map((alert) => alert.id);
  const [first = '', ...rest] = ids();
  onAlertDeleted.mock.calls[0]?.[0](first);
  expect(ids()).toEqual(rest);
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

it("keeps trying while the server is connected but can't read its database, without showing a loading state", async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    const down = [
      vi.spyOn(api, 'getWatchlist').mockRejectedValue(offline()),
      vi.spyOn(api, 'listAlerts').mockRejectedValue(offline()),
      vi.spyOn(api, 'listAlertEvents').mockRejectedValue(offline()),
    ];
    const failed = () => {
      expect(useWatchlistStore.getState().status).toBe('error');
      expect(useAlertStore.getState().status).toBe('error');
    };
    setState('connected');
    stop = startServerSync();
    await vi.waitFor(failed);

    const shown: string[] = [];
    const unwatch = useWatchlistStore.subscribe(({ status }) => shown.push(status));
    vi.advanceTimersByTime(RETRY_INTERVAL_MS);
    await vi.waitFor(() => {
      for (const request of down) expect(request).toHaveBeenCalledTimes(2);
      failed();
    });

    for (const request of down) request.mockRestore();
    const listEvents = vi.spyOn(api, 'listAlertEvents');
    vi.advanceTimersByTime(RETRY_INTERVAL_MS);
    await vi.waitFor(() => {
      expect(useWatchlistStore.getState().status).toBe('ready');
      expect(useAlertStore.getState().status).toBe('ready');
    });
    unwatch();
    expect(shown).not.toContain('loading');
    expect(listEvents).toHaveBeenCalledOnce();

    // ** Nothing is asked for again once everything has loaded.
    await listEvents.mock.results[0]?.value;
    const getWatchlist = vi.spyOn(api, 'getWatchlist');
    vi.advanceTimersByTime(RETRY_INTERVAL_MS);
    expect(getWatchlist).not.toHaveBeenCalled();
    expect(listEvents).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it('leaves retrying to the reconnect while the server is away', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    const getWatchlist = vi.spyOn(api, 'getWatchlist').mockRejectedValue(offline());
    stop = startServerSync();
    await vi.waitFor(() => {
      expect(useWatchlistStore.getState().status).toBe('error');
    });
    vi.advanceTimersByTime(3 * RETRY_INTERVAL_MS);
    expect(getWatchlist).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
