import type { PriceAlert } from '@aperture/shared/alerts';
import { normalizeSymbol } from '@aperture/shared/symbols';
import { sortAlerts } from '../alerts/alertDisplay';

/** One symbol's alerts in the alerts table's order: above before below, then by target price. */
export function alertsForSymbol(alerts: readonly PriceAlert[], symbol: string): PriceAlert[] {
  const key = normalizeSymbol(symbol);
  return sortAlerts(alerts.filter((alert) => normalizeSymbol(alert.symbol) === key));
}
