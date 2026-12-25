import type { AlertEvent, PriceAlert } from '@aperture/shared/alerts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissAllToasts, useToastStore } from '../../components/ui/toastStore';
import { ApiError } from '../../data/api';
import { api, resetDemoData } from '../../data/dataLayer';
import { resetSimulation, updateSimulation } from '../../data/simulationStore';
import { MAX_ALERT_EVENTS, useAlertStore } from './alertStore';

const store = () => useAlertStore.getState();
const shown = (id: string) => store().alerts.find((a) => a.id === id);
const toasts = () => useToastStore.getState().toasts;

const MSFT = 'alert-seed-msft';
const NVDA = 'alert-seed-nvda';

function later(alert: PriceAlert, patch: Partial<PriceAlert>, ms = 60_000): PriceAlert {
  return { ...alert, ...patch, updatedAt: new Date(Date.parse(alert.updatedAt) + ms).toISOString() };
}

function event(id: string, triggeredAt: string, symbol = 'MSFT'): AlertEvent {
  return {
    id,
    alertId: MSFT,
    symbol,
    condition: 'above',
    targetPrice: 100,
    tag: 'buy',
    field: 'last',
    price: 100.5,
    triggeredAt,
  };
}

async function loaded(): Promise<void> {
  await store().load();
  expect(store().status).toBe('ready');
}

beforeEach(async () => {
  resetSimulation();
  updateSimulation({ apiLatencyMs: 0 });
  await resetDemoData();
  useAlertStore.setState(useAlertStore.getInitialState(), true);
  dismissAllToasts();
});

describe('load', () => {
  it('loads the alerts and reports loading while the request runs', async () => {
    const pending = store().load();
    expect(store().status).toBe('loading');
    await pending;
    expect(store().status).toBe('ready');
    expect(store().error).toBeNull();
    expect(
      store()
        .alerts.map((a) => a.symbol)
        .sort(),
    ).toEqual(['AAPL', 'MSFT', 'NVDA', 'TSLA']);
  });

  it('shares one request between calls made while it is in flight', async () => {
    const list = vi.spyOn(api, 'listAlerts');
    const first = store().load();
    const second = store().load();
    expect(second).toBe(first);
    await first;
    expect(list).toHaveBeenCalledTimes(1);
    await store().load();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('starts a new request when forced and ignores the load it replaces', async () => {
    const stale = await api.listAlerts();
    let releaseStale: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (releaseStale = resolve));
    const list = vi.spyOn(api, 'listAlerts').mockImplementationOnce(async () => {
      await gate;
      return stale;
    });
    const first = store().load();
    await api.deleteAlert(MSFT);
    const forced = store().load({ force: true });
    expect(forced).not.toBe(first);
    // A plain load joins the forced one.
    expect(store().load()).toBe(forced);
    await forced;
    expect(shown(MSFT)).toBeUndefined();

    releaseStale();
    await expect(first).resolves.toBeUndefined();
    expect(shown(MSFT)).toBeUndefined();
    expect(store().status).toBe('ready');
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('resolves with an error status when the API fails, and a retry recovers', async () => {
    updateSimulation({ failNextApiCall: true });
    await expect(store().load()).resolves.toBeUndefined();
    expect(store().status).toBe('error');
    expect(store().error).toMatch(/unavailable/i);
    expect(store().alerts).toEqual([]);

    await store().load();
    expect(store().status).toBe('ready');
    expect(store().error).toBeNull();
    expect(store().alerts).toHaveLength(4);
  });

  it('never rejects, even for unexpected or synchronous errors', async () => {
    vi.spyOn(api, 'listAlerts').mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await expect(store().load()).resolves.toBeUndefined();
    expect(store()).toMatchObject({ status: 'error', error: "Couldn't load alerts." });
    expect(store().inflightLoad).toBeNull();
  });

  it('keeps a copy pushed during the request when it is newer than the loaded one', async () => {
    await loaded();
    const stale = shown(MSFT)!;
    const pushed = later(stale, { armed: false, triggerCount: 1 });
    vi.spyOn(api, 'listAlerts').mockImplementationOnce(() => {
      store().applyServerUpdate(pushed);
      return Promise.resolve([stale]);
    });
    await store().load();
    expect(store().alerts).toEqual([pushed]);
  });

  it('does not revive an alert deleted while the load was in flight', async () => {
    await loaded();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const snapshot = await api.listAlerts();
    vi.spyOn(api, 'listAlerts').mockImplementationOnce(async () => {
      await gate;
      return snapshot;
    });
    const reload = store().load();
    await store().remove(MSFT);
    release();
    await reload;
    expect(shown(MSFT)).toBeUndefined();
  });
});

describe('create and update', () => {
  it('adds a created alert and returns it', async () => {
    await loaded();
    const created = await store().create({ symbol: 'amd', condition: 'below', targetPrice: 90, tag: 'buy' });
    expect(created).toMatchObject({ symbol: 'AMD', enabled: true, armed: true });
    expect(shown(created.id)).toEqual(created);
  });

  it('rejects with the API validation error and leaves the list alone', async () => {
    await loaded();
    const before = store().alerts;
    const error = await store()
      .create({ symbol: 'AMD', condition: 'above', targetPrice: 0, tag: 'buy' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).details.map((d) => d.field)).toEqual(['targetPrice']);
    expect(store().alerts).toBe(before);
  });

  it('replaces the alert with the saved version', async () => {
    await loaded();
    const saved = await store().update(MSFT, { targetPrice: 1234.5, note: null });
    expect(shown(MSFT)).toEqual(saved);
    expect(saved).toMatchObject({ targetPrice: 1234.5, note: null });
  });

  it('drops an alert the server no longer has and still rejects', async () => {
    await loaded();
    await api.deleteAlert(MSFT);
    await expect(store().update(MSFT, { targetPrice: 5 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(shown(MSFT)).toBeUndefined();
  });
});

it('shows an alert the server saved without managing to answer', async () => {
  await loaded();
  const create = api.createAlert.bind(api);
  vi.spyOn(api, 'createAlert').mockImplementation(async (input) => {
    await create(input);
    throw new ApiError('UNAVAILABLE', 'The Aperture server took too long to answer.', 503);
  });
  const request = store().create({ symbol: 'AMD', condition: 'above', targetPrice: 999, tag: 'buy' });
  await expect(request).rejects.toThrow('took too long');
  await vi.waitFor(() => {
    expect(store().alerts.map((a) => a.symbol)).toContain('AMD');
  });
});

describe('setEnabled', () => {
  it('shows the change at once and keeps the server copy afterwards', async () => {
    await loaded();
    const pending = store().setEnabled(MSFT, false);
    expect(shown(MSFT)?.enabled).toBe(false);
    await pending;
    expect(shown(MSFT)?.enabled).toBe(false);
    expect((await api.listAlerts()).find((a) => a.id === MSFT)?.enabled).toBe(false);
    expect(toasts()).toEqual([]);
  });

  it('shows a re-enabled alert as armed, as the server re-arms it', async () => {
    await loaded();
    store().applyServerUpdate(later(shown(NVDA)!, { armed: false }, 1));
    const pending = store().setEnabled(NVDA, true);
    expect(shown(NVDA)).toMatchObject({ enabled: true, armed: true });
    await pending;
    expect(shown(NVDA)).toMatchObject({ enabled: true, armed: true });
  });

  it('rolls back and shows an error toast when the server rejects it', async () => {
    await loaded();
    updateSimulation({ failNextApiCall: true });
    const pending = store().setEnabled(MSFT, false);
    expect(shown(MSFT)?.enabled).toBe(false);
    await expect(pending).resolves.toBeUndefined();
    expect(shown(MSFT)?.enabled).toBe(true);
    expect(toasts()).toMatchObject([{ tone: 'error', title: "Couldn't disable the MSFT alert" }]);
  });

  it('lets the newest flip decide when an earlier one fails', async () => {
    await loaded();
    updateSimulation({ failNextApiCall: true });
    const first = store().setEnabled(MSFT, false);
    const second = store().setEnabled(MSFT, true);
    const third = store().setEnabled(MSFT, false);
    await Promise.all([first, second, third]);
    expect(shown(MSFT)?.enabled).toBe(false);
    expect((await api.listAlerts()).find((a) => a.id === MSFT)?.enabled).toBe(false);
    expect(toasts()).toEqual([]);
  });

  it('falls back to the last confirmed state when the newest flip fails', async () => {
    await loaded();
    const first = store().setEnabled(MSFT, false);
    updateSimulation({ failNextApiCall: true });
    const second = store().setEnabled(MSFT, true);
    await Promise.all([first, second]);
    expect(shown(MSFT)?.enabled).toBe(false);
    expect(toasts()).toMatchObject([{ tone: 'error', title: "Couldn't enable the MSFT alert" }]);
  });

  it('does nothing when the alert already has that state', async () => {
    await loaded();
    const update = vi.spyOn(api, 'updateAlert');
    await store().setEnabled(MSFT, true);
    await store().setEnabled('missing', false);
    expect(update).not.toHaveBeenCalled();
  });

  it('removes an alert that was deleted on the server and says so', async () => {
    await loaded();
    await api.deleteAlert(MSFT);
    await store().setEnabled(MSFT, false);
    expect(shown(MSFT)).toBeUndefined();
    expect(toasts()).toMatchObject([{ tone: 'warning', title: 'The MSFT alert no longer exists' }]);
  });

  it('keeps the pending value when the server pushes an older state meanwhile', async () => {
    await loaded();
    const pending = store().setEnabled(MSFT, false);
    store().applyServerUpdate(later(shown(MSFT)!, { enabled: true, armed: false, triggerCount: 1 }, 1));
    expect(shown(MSFT)).toMatchObject({ enabled: false, triggerCount: 1 });
    await pending;
    expect(shown(MSFT)?.enabled).toBe(false);
  });
});

describe('remove', () => {
  it('hides the alert at once and deletes it on the server', async () => {
    await loaded();
    const pending = store().remove(MSFT);
    expect(shown(MSFT)).toBeUndefined();
    await pending;
    expect(shown(MSFT)).toBeUndefined();
    expect((await api.listAlerts()).some((a) => a.id === MSFT)).toBe(false);
  });

  it('restores the alert and shows an error toast when the delete fails', async () => {
    await loaded();
    const order = store().alerts.map((a) => a.id);
    updateSimulation({ failNextApiCall: true });
    await expect(store().remove(MSFT)).resolves.toBeUndefined();
    expect(store().alerts.map((a) => a.id)).toEqual(order);
    expect(toasts()).toMatchObject([{ tone: 'error', title: "Couldn't delete the MSFT alert" }]);
  });

  it('sends one delete for repeated clicks', async () => {
    await loaded();
    const remove = vi.spyOn(api, 'deleteAlert');
    await Promise.all([store().remove(MSFT), store().remove(MSFT)]);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('treats an alert already deleted elsewhere as removed', async () => {
    await loaded();
    await api.deleteAlert(MSFT);
    await store().remove(MSFT);
    expect(shown(MSFT)).toBeUndefined();
    expect(toasts()).toEqual([]);
  });
});

describe('applyServerUpdate', () => {
  it('ignores unknown alerts until the list has loaded', async () => {
    const seed = await api.listAlerts();
    const extra = { ...seed[0]!, id: 'alert-new' };
    store().applyServerUpdate(extra);
    expect(store().alerts).toEqual([]);
    await loaded();
    store().applyServerUpdate(extra);
    expect(shown('alert-new')).toEqual(extra);
  });

  it('applies newer updates and ignores older ones', async () => {
    await loaded();
    const current = shown(MSFT)!;
    const newer = later(current, { armed: false, triggerCount: 2 });
    store().applyServerUpdate(newer);
    expect(shown(MSFT)).toEqual(newer);
    store().applyServerUpdate(later(current, { triggerCount: 1 }, 1_000));
    expect(shown(MSFT)).toEqual(newer);
  });

  it('ignores pushes for an alert the user deleted', async () => {
    await loaded();
    const current = shown(MSFT)!;
    await store().remove(MSFT);
    store().applyServerUpdate(later(current, { armed: false }));
    expect(shown(MSFT)).toBeUndefined();
  });

  it('reads the alerts again when another window creates one during a load', async () => {
    const [seed] = await api.listAlerts();
    const listAlerts = vi.spyOn(api, 'listAlerts').mockImplementationOnce(() => new Promise(() => undefined));
    void store().load();
    await vi.waitFor(() => {
      expect(listAlerts).toHaveBeenCalledOnce();
    });
    store().applyServerUpdate({ ...seed!, id: 'alert-new' });
    await vi.waitFor(() => {
      expect(store().status).toBe('ready');
    });
    expect(listAlerts).toHaveBeenCalledTimes(2);
  });
});

it('drops an alert deleted in another window, and keeps late updates from bringing it back', async () => {
  await loaded();
  const current = shown(MSFT)!;
  store().applyServerDelete(MSFT);
  expect(shown(MSFT)).toBeUndefined();
  store().applyServerUpdate(later(current, { armed: false }));
  expect(shown(MSFT)).toBeUndefined();
  expect(toasts()).toEqual([]);
});

describe('trigger events', () => {
  it('keeps events newest first and reports duplicates', () => {
    expect(store().recordEvent(event('e1', '2026-10-30T14:00:00.000Z'))).toBe(true);
    expect(store().recordEvent(event('e3', '2026-10-30T14:02:00.000Z'))).toBe(true);
    expect(store().recordEvent(event('e2', '2026-10-30T14:01:00.000Z'))).toBe(true);
    expect(store().recordEvent(event('e3', '2026-10-30T14:02:00.000Z'))).toBe(false);
    expect(store().events.map((e) => e.id)).toEqual(['e3', 'e2', 'e1']);
  });

  it(`keeps at most ${MAX_ALERT_EVENTS} events`, () => {
    for (let i = 0; i < MAX_ALERT_EVENTS + 5; i++) {
      store().recordEvent(event(`e${i}`, new Date(Date.UTC(2026, 9, 30, 14, 0, i)).toISOString()));
    }
    expect(store().events).toHaveLength(MAX_ALERT_EVENTS);
    expect(store().events[0]?.id).toBe(`e${MAX_ALERT_EVENTS + 4}`);
  });

  it('clears the log', () => {
    store().recordEvent(event('e1', '2026-10-30T14:00:00.000Z'));
    store().clearEvents();
    expect(store().events).toEqual([]);
  });
});
