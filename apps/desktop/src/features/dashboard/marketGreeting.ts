import { closingTimes, marketSession, type MarketSession } from '../shell/marketSession';

/** Wording for the dashboard header: a greeting by local time and a sentence on the US session. */

const MARKET_TIME_ZONE = 'America/New_York';

/** "Good morning" from 05:00, "Good afternoon" from 12:00, "Good evening" from 18:00 until 05:00, local time. */
export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export interface SessionView {
  label: string;
  tone: 'gain' | 'warning' | 'muted';
  /** The dot pulses only while regular trading is live. */
  pulse: boolean;
  detail: string;
}

const SESSION_VIEWS: Readonly<Record<MarketSession, Omit<SessionView, 'detail'>>> = {
  open: {
    label: 'Market open',
    tone: 'gain',
    pulse: true,
  },
  'pre-market': {
    label: 'Pre-market',
    tone: 'warning',
    pulse: false,
  },
  'after-hours': {
    label: 'After hours',
    tone: 'warning',
    pulse: false,
  },
  closed: {
    label: 'Market closed',
    tone: 'muted',
    pulse: false,
  },
};

/** The US session at `epochMs`, with the day's real closing time (some days end early). */
export function sessionView(epochMs: number): SessionView {
  const session = marketSession(epochMs);
  return { ...SESSION_VIEWS[session], detail: sessionDetail(session, epochMs) };
}

function sessionDetail(session: MarketSession, epochMs: number): string {
  const times = closingTimes(epochMs);
  if (session === 'closed' || times === null) {
    return 'US stock markets are closed. Crypto trades around the clock.';
  }
  if (session === 'pre-market') return 'Regular trading opens at 09:30 ET.';
  if (session === 'open') return `US stock markets are open until ${times.close} ET.`;
  return `Regular trading closed at ${times.close} ET. After-hours trading runs until ${times.afterHoursEnd} ET.`;
}

const MARKET_DATE = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  timeZone: MARKET_TIME_ZONE,
});

/** The New York calendar date, e.g. "Saturday, November 7", or "" for an invalid time. */
export function formatMarketDate(epochMs: number): string {
  const date = new Date(epochMs);
  return Number.isNaN(date.getTime()) ? '' : MARKET_DATE.format(date);
}
