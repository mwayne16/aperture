import type { AlertEvent, PriceAlert } from '@aperture/shared/alerts';
import type { Quote } from '@aperture/shared/marketData';
import type { Watchlist } from '@aperture/shared/watchlist';

/** State of the app's realtime connection to the server. */
export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface ConnectionInfo {
  state: ConnectionState;
  /** Name of the upstream feed, e.g. "Alpaca IEX" or "Simulated feed". */
  feedName: string;
  /** True when the feed is simulated. The UI must show a visible marker whenever this is true. */
  simulated: boolean;
  /** Epoch ms of the last message received from the server, or null if none yet. */
  lastMessageAt: number | null;
  /** Reconnect attempt count while reconnecting, else 0. */
  reconnectAttempt: number;
  /** Epoch ms of the next reconnect attempt while reconnecting, else null. */
  nextRetryAt: number | null;
  /** Human-readable reason for the last disconnect or error, if any. */
  error: string | null;
}

export type Unsubscribe = () => void;

/**
 * The app's realtime connection. `live/realtimeClient.ts` connects to the server's WebSocket, and
 * `mock/mockRealtime.ts` simulates it for the demo and tests.
 *
 * Contract:
 * - One connection per window. Components never open their own.
 * - `setSubscriptions` replaces the desired symbol set. Duplicates are ignored, and only the
 *   difference is sent upstream.
 * - Quote updates arrive in batches with at most one quote per symbol (coalesced). Each quote is a
 *   full snapshot for that symbol, not a delta.
 * - After every (re)connect the client resubscribes and emits one snapshot batch covering all
 *   subscribed symbols, so state recovers without relying on missed events.
 * - Alerts are evaluated on the backend side. `onAlert` delivers each trigger once per event id.
 *   `onAlertUpdated` delivers the alert's new persisted state (armed, lastTriggeredAt, etc.).
 * - `onAlertUpdated`, `onAlertDeleted` and `onWatchlist` also deliver what the user saves in any window,
 *   including this one.
 */
export interface RealtimeClient {
  connect(): void;
  disconnect(): void;
  setSubscriptions(symbols: readonly string[]): void;
  /** The symbol whose page is open, or null. The server streams it ahead of symbols that only have alerts. */
  setFocus(symbol: string | null): void;
  getConnection(): ConnectionInfo;
  onConnection(listener: (info: ConnectionInfo) => void): Unsubscribe;
  onQuotes(listener: (quotes: readonly Quote[]) => void): Unsubscribe;
  onAlert(listener: (event: AlertEvent) => void): Unsubscribe;
  onAlertUpdated(listener: (alert: PriceAlert) => void): Unsubscribe;
  onAlertDeleted(listener: (id: string) => void): Unsubscribe;
  onWatchlist(listener: (watchlist: Watchlist) => void): Unsubscribe;
}
