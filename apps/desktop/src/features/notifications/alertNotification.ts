import type { AlertEvent } from '@aperture/shared/alerts';
import { triggerNotice } from '../alerts/alertDisplay';
import type { AppNotification } from './notificationRules';

/** The inbox entry for one alert trigger. The event id keeps a re-delivered trigger from adding a second entry. */
export function alertNotification(event: AlertEvent, simulated: boolean): Omit<AppNotification, 'read'> {
  const { title, description } = triggerNotice(event, simulated);
  const at = Date.parse(event.triggeredAt);
  return {
    id: `alert:${event.id}`,
    kind: 'alert',
    title,
    body: description,
    at: Number.isFinite(at) ? at : Date.now(),
    symbol: event.symbol,
  };
}
