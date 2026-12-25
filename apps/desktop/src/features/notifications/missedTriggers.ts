import type { AlertEvent } from '@aperture/shared/alerts';
import { api } from '../../data/dataLayer';
import { useAlertStore } from '../alerts/alertStore';
import { alertNotification } from './alertNotification';
import { useNotificationStore } from './notificationStore';

/** Epoch ms of the newest trigger this device has seen. */
const LAST_TRIGGER_STORAGE_KEY = 'aperture.lastTriggerAt';

const triggerTime = (event: AlertEvent) => Date.parse(event.triggeredAt) || 0;

function lastSeen(): number | null {
  try {
    const stored = window.localStorage.getItem(LAST_TRIGGER_STORAGE_KEY);
    return stored === null ? null : Number(stored) || 0;
  } catch {
    return null;
  }
}

/** Remembers that the triggers up to this time were seen, so they never count as missed. */
function rememberSeen(at: number): void {
  try {
    window.localStorage.setItem(LAST_TRIGGER_STORAGE_KEY, String(Math.max(at, lastSeen() ?? 0)));
  } catch {
    // ** Storage can be blocked. Missed triggers are then only listed in the trigger history.
  }
}

export function rememberTrigger(event: AlertEvent): void {
  rememberSeen(triggerTime(event));
}

/**
 * Loads the server's trigger history, and adds the triggers from while the app was closed or offline to the
 * notification inbox. The first run on a device adds none, so an old history doesn't fill the inbox.
 * Never rejects: resolves to false when the history couldn't be loaded.
 */
export async function syncTriggers(): Promise<boolean> {
  // ** Read before asking, because a trigger that arrives meanwhile moves it past the missed ones.
  const since = lastSeen();
  let events: AlertEvent[];
  try {
    events = await api.listAlertEvents();
  } catch {
    return false;
  }
  useAlertStore.getState().mergeEvents(events);
  if (since !== null) {
    for (const event of events) {
      if (triggerTime(event) > since) useNotificationStore.getState().add(alertNotification(event, false));
    }
  }
  rememberSeen(Math.max(0, ...events.map(triggerTime)));
  return true;
}
