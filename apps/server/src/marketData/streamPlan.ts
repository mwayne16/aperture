import { isCryptoSymbol, type ProviderLimits, type StreamChannel, type Subscriptions } from './provider.js';

/** Symbols that need prices, by why they need them. */
export interface Demand {
  /** Symbols open on screen, e.g. a stock page. */
  focus: readonly string[];
  /** Symbols of enabled alerts. */
  alerts: readonly string[];
  /** Watchlist rows. */
  watchlist: readonly string[];
  /** Other symbols the app shows, e.g. search results or the movers list. */
  viewed: readonly string[];
}

export interface SubscriptionPlan {
  /** What to subscribe to on each live stream. */
  streamed: Record<StreamChannel, Subscriptions>;
  /** Symbols that didn't fit a stream and are polled instead. */
  polled: string[];
}

/**
 * Splits demand between the live streams and polling. A stream takes a limited number of subscriptions, and a
 * symbol's trades and its bid and ask count as one each. Symbols get live trades in priority order while there
 * is room: the watchlist first, because it holds at most 30 symbols and so always fits, then open stock pages,
 * enabled alerts and other symbols the app shows. The rest are polled. Only an open stock page shows bid and
 * ask, so only its symbol takes a second subscription.
 */
export function planSubscriptions(
  demand: Demand,
  caps: ProviderLimits['streamSubscriptionsPerConnection'],
): SubscriptionPlan {
  const streamed: SubscriptionPlan['streamed'] = {
    stocks: { trades: [], quotes: [] },
    crypto: { trades: [], quotes: [] },
  };
  const polled: string[] = [];
  const seen = new Set<string>();

  const channelOf = (symbol: string): StreamChannel => (isCryptoSymbol(symbol) ? 'crypto' : 'stocks');
  const hasRoom = (channel: StreamChannel): boolean => {
    const cap = caps[channel];
    return cap === null || streamed[channel].trades.length + streamed[channel].quotes.length < cap;
  };
  const addTrades = (symbols: readonly string[]): void => {
    for (const symbol of symbols) {
      if (seen.has(symbol)) continue;
      seen.add(symbol);
      const channel = channelOf(symbol);
      if (hasRoom(channel)) streamed[channel].trades.push(symbol);
      else polled.push(symbol);
    }
  };

  addTrades(demand.watchlist);
  addTrades(demand.focus);
  for (const symbol of new Set(demand.focus)) {
    const channel = channelOf(symbol);
    if (hasRoom(channel) && streamed[channel].trades.includes(symbol)) streamed[channel].quotes.push(symbol);
  }
  addTrades(demand.alerts);
  addTrades(demand.viewed);
  return { streamed, polled };
}
