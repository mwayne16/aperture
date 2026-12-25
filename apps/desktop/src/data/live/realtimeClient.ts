import type { AlertEvent, PriceAlert } from '@aperture/shared/alerts';
import type { MarketDataStatus, Quote } from '@aperture/shared/marketData';
import {
  MAX_REALTIME_SUBSCRIPTIONS,
  type RealtimeClientMessage,
  type RealtimeServerMessage,
} from '@aperture/shared/realtime';
import { normalizeSymbol } from '@aperture/shared/symbols';
import type { Watchlist } from '@aperture/shared/watchlist';
import type { ConnectionInfo, RealtimeClient } from '../realtime';
import { feedProblem } from './feedProblem';

/** Shown until the server names its data feed. */
const SERVER_NAME = 'Aperture server';
const UNREACHABLE = "Can't reach the Aperture server. Check that it is running.";
const LOST = 'The connection to the Aperture server was lost.';

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_CAP_MS = 30_000;
/** "Last message" times on screen need no more precision, and each update re-renders them. */
const MESSAGE_TIME_STEP_MS = 1_000;
const REMEMBERED_EVENTS = 200;

/** Delay before retry `attempt` (from 1): 1 s doubling to 30 s, shortened by up to a fifth so windows don't retry in step. */
function backoffDelay(attempt: number, random: () => number): number {
  const delay = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1));
  return Math.round(delay * (1 - 0.2 * random()));
}

/** A set of listeners. One that throws never stops the feed or the others. */
function createListeners<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    add: (listener: (value: T) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit: (value: T) => {
      for (const listener of [...listeners]) {
        try {
          listener(value);
        } catch (error) {
          console.error('Realtime listener failed', error);
        }
      }
    },
  };
}

/**
 * The app's connection to the server's WebSocket. It counts as connected once the server's first status
 * arrives, and then sends the wanted symbols and the open page again, which makes the server answer with a
 * snapshot. When the connection drops, the last quotes are marked stale and it retries with growing delays.
 */
export function createRealtimeClient(url: string, random: () => number = Math.random): RealtimeClient {
  let connection: ConnectionInfo = {
    state: 'disconnected',
    feedName: SERVER_NAME,
    simulated: false,
    lastMessageAt: null,
    reconnectAttempt: 0,
    nextRetryAt: null,
    error: null,
  };
  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let everConnected = false;
  let failures = 0;
  let wanted = new Set<string>();
  let focus: string | null = null;
  const delivered = new Map<string, Quote>();
  const seenEvents = new Set<string>();

  const connectionListeners = createListeners<ConnectionInfo>();
  const quoteListeners = createListeners<readonly Quote[]>();
  const alertListeners = createListeners<AlertEvent>();
  const alertUpdateListeners = createListeners<PriceAlert>();
  const alertDeletionListeners = createListeners<string>();
  const watchlistListeners = createListeners<Watchlist>();

  function setConnection(patch: Partial<ConnectionInfo>): void {
    connection = { ...connection, ...patch };
    connectionListeners.emit(connection);
  }

  function send(message: RealtimeClientMessage): void {
    if (connection.state === 'connected') socket?.send(JSON.stringify(message));
  }

  function deliver(quotes: readonly Quote[]): void {
    // ** A batch already on its way can still hold symbols the app has since dropped.
    const current = quotes.filter((quote) => wanted.has(quote.symbol));
    if (current.length === 0) return;
    for (const quote of current) delivered.set(quote.symbol, quote);
    quoteListeners.emit(current);
  }

  function markQuotesStale(): void {
    deliver(
      [...delivered.values()]
        .filter((quote) => quote.status === 'live' || quote.status === 'delayed')
        .map((quote) => ({ ...quote, status: 'stale', updatedAt: Date.now() })),
    );
  }

  function received(message: RealtimeServerMessage): void {
    const now = Date.now();
    if (message.type === 'status') {
      statusReceived(message.status, now);
      return;
    }
    if (now - (connection.lastMessageAt ?? 0) >= MESSAGE_TIME_STEP_MS) setConnection({ lastMessageAt: now });
    switch (message.type) {
      case 'quotes':
        deliver(message.quotes);
        return;
      case 'alert':
        if (seenEvents.has(message.event.id)) return;
        seenEvents.add(message.event.id);
        for (const oldest of seenEvents) {
          if (seenEvents.size <= REMEMBERED_EVENTS) break;
          seenEvents.delete(oldest);
        }
        alertListeners.emit(message.event);
        return;
      case 'alertUpdated':
        alertUpdateListeners.emit(message.alert);
        return;
      case 'alertDeleted':
        alertDeletionListeners.emit(message.id);
        return;
      case 'watchlist':
        watchlistListeners.emit(message.watchlist);
        return;
      case 'error':
        console.warn(`The server refused a realtime message: ${message.message}`);
    }
  }

  function statusReceived(status: MarketDataStatus, now: number): void {
    const opening = connection.state !== 'connected';
    failures = 0;
    everConnected = true;
    setConnection({
      state: 'connected',
      feedName: status.feedName ?? SERVER_NAME,
      lastMessageAt: now,
      reconnectAttempt: 0,
      nextRetryAt: null,
      error: feedProblem(status),
    });
    if (!opening) return;
    if (wanted.size > 0) send({ type: 'subscribe', symbols: [...wanted] });
    if (focus !== null) send({ type: 'focus', symbol: focus });
  }

  function open(): void {
    const opened = new WebSocket(url);
    socket = opened;
    opened.addEventListener('message', (event: MessageEvent<string>) => {
      if (socket !== opened) return;
      let message: RealtimeServerMessage;
      try {
        message = JSON.parse(event.data) as RealtimeServerMessage;
      } catch {
        console.warn('The server sent a realtime message that is not JSON.');
        return;
      }
      received(message);
    });
    // Browsers report a failed connection as an error followed by a close, so the close covers both.
    opened.addEventListener('close', () => {
      if (socket === opened) dropped();
    });
  }

  function dropped(): void {
    socket = null;
    failures += 1;
    const delay = backoffDelay(failures, random);
    retryTimer = setTimeout(() => {
      setConnection({ nextRetryAt: null });
      if (socket === null && connection.state !== 'disconnected') open();
    }, delay);
    const lost = connection.state === 'connected';
    setConnection({
      // ** Nothing was lost before the first connection, so starting ahead of the server isn't an outage.
      state: everConnected ? 'reconnecting' : 'connecting',
      reconnectAttempt: failures,
      nextRetryAt: Date.now() + delay,
      error: lost ? LOST : UNREACHABLE,
    });
    if (lost) markQuotesStale();
  }

  return {
    connect() {
      if (connection.state !== 'disconnected') return;
      setConnection({ state: 'connecting', error: null });
      open();
    },

    disconnect() {
      if (connection.state === 'disconnected') return;
      clearTimeout(retryTimer);
      const closing = socket;
      socket = null;
      closing?.close();
      failures = 0;
      everConnected = false;
      setConnection({ state: 'disconnected', reconnectAttempt: 0, nextRetryAt: null, error: null });
      markQuotesStale();
    },

    setSubscriptions(symbols) {
      const next = new Set([...new Set(symbols.map(normalizeSymbol))].slice(0, MAX_REALTIME_SUBSCRIPTIONS));
      const removed = [...wanted].filter((symbol) => !next.has(symbol));
      const added = [...next].filter((symbol) => !wanted.has(symbol));
      wanted = next;
      for (const symbol of removed) delivered.delete(symbol);
      // ** Removals go first, so a swap never passes the server's limit on the way.
      if (removed.length > 0) send({ type: 'unsubscribe', symbols: removed });
      if (added.length > 0) send({ type: 'subscribe', symbols: added });
    },

    setFocus(symbol) {
      const next = symbol === null ? null : normalizeSymbol(symbol);
      if (next === focus) return;
      focus = next;
      send({ type: 'focus', symbol: next });
    },

    getConnection: () => connection,
    onConnection: connectionListeners.add,
    onQuotes: quoteListeners.add,
    onAlert: alertListeners.add,
    onAlertUpdated: alertUpdateListeners.add,
    onAlertDeleted: alertDeletionListeners.add,
    onWatchlist: watchlistListeners.add,
  };
}
