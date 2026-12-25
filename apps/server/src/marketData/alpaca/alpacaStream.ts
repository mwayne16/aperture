import { streaming, type MarketDataClient } from '@alpacahq/alpaca-trade-api';
import type {
  MarketStream,
  StreamChannel,
  StreamHandlers,
  StreamStatus,
  Subscriptions,
} from '../provider.js';
import { normalizeQuote, normalizeTrade } from './alpacaPayloads.js';

/** Reconnect attempts after a drop before a channel stops trying (the server retries it later). */
const MAX_RECONNECT_ATTEMPTS = 10;

export interface AlpacaStreamOptions {
  data: MarketDataClient;
  feed: 'iex' | 'sip' | 'delayed_sip';
  handlers: StreamHandlers;
  /** Replaces each channel's address, for tests. */
  urls?: Partial<Record<StreamChannel, string>>;
  /**
   * Shorter waits, for tests. By default a drop is retried 10 times, 1 s doubling to 64 s, and a connection
   * that leaves a ping unanswered for 5 s counts as dropped (one ping every 10 s). `pongMs` must be shorter
   * than `pingMs`, because the next ping starts the wait again.
   */
  reconnect?: { maxAttempts?: number; initialMs?: number; maxMs?: number; pingMs?: number; pongMs?: number };
}

interface Failure {
  message: string;
  retryable: boolean;
}

/**
 * What Alpaca's stream error codes mean for the user, by the SDK's text for each code. The keys travel
 * in the auth frame, so stream errors are always replaced with these words and never passed on.
 */
const FAILURES: Record<string, Failure> = {
  'not authenticated': { message: 'Alpaca rejected the API keys.', retryable: false },
  'auth failed': { message: 'Alpaca rejected the API keys.', retryable: false },
  'auth timeout': { message: 'Alpaca timed out waiting for the stream to sign in.', retryable: true },
  'connection limit exceeded': {
    message:
      'Another connection is already using these Alpaca keys; the plan allows one per feed. Stop the other server or app.',
    retryable: true,
  },
  'symbol limit exceeded': {
    message: 'Alpaca refused more symbols than the plan allows on one connection.',
    retryable: true,
  },
  'insufficient subscription': {
    message:
      "The Alpaca plan doesn't include this stream. The free plan covers the IEX feed (ALPACA_DATA_FEED=iex).",
    retryable: false,
  },
  'slow client': {
    message: 'Alpaca closed the stream because the server read it too slowly.',
    retryable: true,
  },
};

const without = (symbols: readonly string[], others: readonly string[]) => {
  const excluded = new Set(others);
  return symbols.filter((symbol) => !excluded.has(symbol));
};

/** Errors about a single message, which leave the connection itself working. */
const MESSAGE_ERROR = /^failed to (decode|process) message/;

type Client = streaming.StockDataStream | streaming.CryptoDataStream;

interface Connection {
  client: Client;
  /** What was last asked for. */
  wanted: Subscriptions;
  attempt: number;
  failure: Failure | null;
  closing: boolean;
}

/**
 * Alpaca's stocks and crypto streams behind one MarketStream. Each channel connects the first time it has
 * symbols and then stays open. The SDK reconnects with backoff and resubscribes; this adapter checks each
 * tick, reports each channel's state in plain words, and only reports a channel disconnected once the SDK
 * has stopped retrying.
 */
export function openAlpacaStream(options: AlpacaStreamOptions): MarketStream {
  const connections: Partial<Record<StreamChannel, Connection>> = {};
  const { handlers } = options;

  /** `notice` is a refusal reported while the channel stays connected, e.g. a symbol limit. */
  function report(
    channel: StreamChannel,
    state: StreamStatus['state'],
    connection: Connection,
    notice: string | null = null,
  ): void {
    const failure = connection.closing ? null : connection.failure;
    let error = state === 'connected' ? notice : (failure?.message ?? null);
    if (state === 'disconnected' && !connection.closing && error === null)
      error = 'The connection to Alpaca closed.';
    if (
      state === 'disconnected' &&
      !connection.closing &&
      connection.attempt > 0 &&
      failure?.retryable !== false
    ) {
      error = `${error ?? 'The connection to Alpaca closed.'} Stopped retrying after ${String(connection.attempt)} attempts.`;
    }
    handlers.onStatus({
      channel,
      state,
      reconnectAttempt: state === 'reconnecting' ? connection.attempt : 0,
      error,
      retryable: failure?.retryable ?? true,
    });
  }

  function open(channel: StreamChannel): Connection {
    const settings = {
      url: options.urls?.[channel],
      maxReconnectAttempts: options.reconnect?.maxAttempts ?? MAX_RECONNECT_ATTEMPTS,
      initialReconnectMs: options.reconnect?.initialMs,
      maxReconnectMs: options.reconnect?.maxMs,
      pingIntervalMs: options.reconnect?.pingMs,
      pongWaitMs: options.reconnect?.pongMs,
    };
    const client: Client =
      channel === 'stocks'
        ? options.data.stockStream({ ...settings, feed: options.feed })
        : options.data.cryptoStream(settings);
    const connection: Connection = {
      client,
      wanted: { trades: [], quotes: [] },
      attempt: 0,
      failure: null,
      closing: false,
    };

    client.onTrade((raw) => {
      const trade = normalizeTrade(raw);
      if (trade) handlers.onTrade(trade);
    });
    client.onQuote((raw) => {
      const quote = normalizeQuote(raw);
      if (quote) handlers.onQuote(quote);
    });
    client.on(streaming.EVENT.SUBSCRIPTION, ({ trades = [], quotes = [] }: Partial<Subscriptions>) => {
      handlers.onSubscribed(channel, { trades, quotes });
      const { wanted } = connection;
      const complete =
        without(wanted.trades, trades).length === 0 && without(wanted.quotes, quotes).length === 0;
      // ** An earlier refusal no longer applies once everything wanted is confirmed.
      if (connection.failure !== null && complete) {
        connection.failure = null;
        report(channel, 'connected', connection);
      }
    });
    client.onError((message) => {
      if (MESSAGE_ERROR.test(message)) return;
      const failure = FAILURES[message] ?? { message: 'The connection to Alpaca failed.', retryable: true };
      connection.failure = failure;
      // ** A refusal on a working connection (symbol limit, missing entitlement) changes no state, so it is
      // reported here; otherwise it would only show as symbols quietly moving to polling.
      if (client.getState() === streaming.STATE.AUTHENTICATED)
        report(channel, 'connected', connection, failure.message);
    });
    client.onStateChange((state) => {
      switch (state) {
        case streaming.STATE.CONNECTING:
          report(channel, connection.attempt > 0 ? 'reconnecting' : 'connecting', connection);
          break;
        case streaming.STATE.AUTHENTICATED:
          connection.attempt = 0;
          connection.failure = null;
          report(channel, 'connected', connection);
          break;
        case streaming.STATE.WAITING_TO_RECONNECT:
          connection.attempt += 1;
          report(channel, 'reconnecting', connection);
          break;
        case streaming.STATE.DISCONNECTED:
          // ** The SDK moves on to "waiting to reconnect" in the same tick when it will retry, so only a
          // close that stays closed is reported.
          queueMicrotask(() => {
            if (client.getState() === streaming.STATE.DISCONNECTED)
              report(channel, 'disconnected', connection);
          });
          break;
        default:
          break;
      }
    });
    client.connect();
    return connection;
  }

  function subscribe(channel: StreamChannel, wanted: Subscriptions): void {
    let connection = connections[channel];
    if (!connection) {
      if (wanted.trades.length === 0) return;
      connection = open(channel);
      connections[channel] = connection;
    }
    const { client } = connection;
    connection.wanted = wanted;
    // ** The SDK corrects its list with every answer, so whatever Alpaca refused is asked for again here.
    const current = client.getSubscriptions();
    const newTrades = without(wanted.trades, current.trades);
    const newQuotes = without(wanted.quotes, current.quotes);
    const oldTrades = without(current.trades, wanted.trades);
    const oldQuotes = without(current.quotes, wanted.quotes);
    // ** Unsubscribe first, so the new subscriptions fit the plan's limit.
    if (oldTrades.length > 0) client.unsubscribeFromTrades(oldTrades);
    if (oldQuotes.length > 0) client.unsubscribeFromQuotes(oldQuotes);
    if (newTrades.length > 0) client.subscribeForTrades(newTrades);
    if (newQuotes.length > 0) client.subscribeForQuotes(newQuotes);
    // ** A channel that gave up while it had nothing to stream would otherwise stay down once symbols return.
    const stopped = client.getState() === streaming.STATE.DISCONNECTED;
    if (stopped && newTrades.length > 0 && !connection.closing && connection.failure?.retryable !== false) {
      client.connect();
    }
  }

  return {
    setSubscriptions(wanted) {
      subscribe('stocks', wanted.stocks);
      subscribe('crypto', wanted.crypto);
    },
    reconnect() {
      for (const connection of Object.values(connections)) {
        const stopped = connection.client.getState() === streaming.STATE.DISCONNECTED;
        if (!stopped || connection.wanted.trades.length === 0) continue;
        connection.failure = null;
        connection.closing = false;
        connection.client.connect();
      }
    },
    close() {
      for (const connection of Object.values(connections)) {
        connection.closing = true;
        connection.client.disconnect();
      }
    },
  };
}
