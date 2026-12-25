import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { tradingHoursOn } from './marketCalendar';

dayjs.extend(utc);
dayjs.extend(timezone);

const MARKET_TIME_ZONE = 'America/New_York';

export type MarketSession = 'pre-market' | 'open' | 'after-hours' | 'closed';

export const MARKET_SESSION_LABELS: Readonly<Record<MarketSession, string>> = {
  'pre-market': 'Pre-market',
  open: 'Open',
  'after-hours': 'After hours',
  closed: 'Closed',
};

const PRE_MARKET_START = 4 * 60;
const REGULAR_START = 9 * 60 + 30;

/**
 * US equity trading session at `epochMs`, read from New York wall-clock time so daylight saving is
 * handled: pre-market 04:00-09:30, open 09:30-16:00, after hours 16:00-20:00, and closed otherwise,
 * all weekend and on exchange holidays. On early-close days trading ends at 13:00 and after hours at 17:00.
 * Each window includes its start minute and excludes its end.
 */
export function marketSession(epochMs: number): MarketSession {
  if (!Number.isFinite(epochMs)) return 'closed';
  const newYork = dayjs(epochMs).tz(MARKET_TIME_ZONE);
  const hours = tradingHoursOn(newYork);
  if (hours === null) return 'closed';
  const minute = newYork.hour() * 60 + newYork.minute();
  if (minute < PRE_MARKET_START) return 'closed';
  if (minute < REGULAR_START) return 'pre-market';
  if (minute < hours.close) return 'open';
  if (minute < hours.afterHoursEnd) return 'after-hours';
  return 'closed';
}

/** The New York times trading ends on the day of `epochMs`, e.g. "16:00" and "20:00", or null when closed. */
export function closingTimes(epochMs: number): { close: string; afterHoursEnd: string } | null {
  if (!Number.isFinite(epochMs)) return null;
  const hours = tradingHoursOn(dayjs(epochMs).tz(MARKET_TIME_ZONE));
  if (hours === null) return null;
  return { close: `${hours.close / 60}:00`, afterHoursEnd: `${hours.afterHoursEnd / 60}:00` };
}
