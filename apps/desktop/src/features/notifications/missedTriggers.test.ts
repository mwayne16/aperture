import type { AlertEvent } from '@aperture/shared/alerts';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../data/api';
import { api } from '../../data/dataLayer';
import { useAlertStore } from '../alerts/alertStore';
import { rememberTrigger, syncTriggers } from './missedTriggers';
import { useNotificationStore } from './notificationStore';

const trigger = (id: string, minute: number): AlertEvent => ({
  id,
  alertId: 'a1',
  symbol: 'AAPL',
  field: 'last',
  condition: 'above',
  targetPrice: 200,
  price: 201,
  tag: 'sell',
  triggeredAt: new Date(Date.UTC(2026, 10, 23, 15, minute)).toISOString(),
});
const inbox = () => useNotificationStore.getState().notifications.map((n) => n.id);
const history = () => useAlertStore.getState().events.map((e) => e.id);

beforeEach(() => {
  localStorage.clear();
  useAlertStore.setState(useAlertStore.getInitialState(), true);
  useNotificationStore.setState({ notifications: [] });
});

it('shows the history on first use without filling the inbox', async () => {
  vi.spyOn(api, 'listAlertEvents').mockResolvedValue([trigger('e2', 2), trigger('e1', 1)]);
  await syncTriggers();
  expect(history()).toEqual(['e2', 'e1']);
  expect(inbox()).toEqual([]);
});

it('adds the triggers that fired while the app was closed to the inbox, once', async () => {
  rememberTrigger(trigger('e1', 1));
  vi.spyOn(api, 'listAlertEvents').mockResolvedValue([trigger('e2', 2), trigger('e1', 1)]);
  await syncTriggers();
  await syncTriggers();
  expect(inbox()).toEqual(['alert:e2']);
});

it('keeps a missed trigger when a newer one arrives while the history loads', async () => {
  rememberTrigger(trigger('e1', 1));
  vi.spyOn(api, 'listAlertEvents').mockImplementation(() => {
    rememberTrigger(trigger('e3', 3));
    return Promise.resolve([trigger('e3', 3), trigger('e2', 2), trigger('e1', 1)]);
  });
  await syncTriggers();
  expect(inbox().sort()).toEqual(['alert:e2', 'alert:e3']);
});

it('leaves everything as it was when the server is away, and catches up later', async () => {
  rememberTrigger(trigger('e1', 1));
  const list = vi.spyOn(api, 'listAlertEvents');
  list.mockRejectedValueOnce(new ApiError('UNAVAILABLE', 'Away.', 503));
  expect(await syncTriggers()).toBe(false);
  expect(inbox()).toEqual([]);
  list.mockResolvedValueOnce([trigger('e2', 2)]);
  expect(await syncTriggers()).toBe(true);
  expect(inbox()).toEqual(['alert:e2']);
});

it('keeps a cleared history cleared, except for newer triggers', async () => {
  const list = vi.spyOn(api, 'listAlertEvents').mockResolvedValue([trigger('e1', 1)]);
  await syncTriggers();
  useAlertStore.getState().clearEvents();
  await syncTriggers();
  expect(history()).toEqual([]);
  list.mockResolvedValue([trigger('e2', 2), trigger('e1', 1)]);
  await syncTriggers();
  expect(history()).toEqual(['e2']);
});
