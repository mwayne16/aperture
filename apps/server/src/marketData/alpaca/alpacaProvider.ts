import { MarketDataClient, TimeFrameUnit, timeFrame, trading } from '@alpacahq/alpaca-trade-api';
import type { BarTimeframe, Instrument } from '@aperture/shared/marketData';
import type { NewsSource } from '../../news/newsSource.js';
import {
  isCryptoSymbol,
  type BarsRequest,
  type MarketDataProvider,
  type ProviderBar,
  type ProviderLimits,
  type ProviderMovers,
  type ProviderSnapshot,
} from '../provider.js';
import { call } from './alpacaErrors.js';
import { createAlpacaNewsSource } from './alpacaNews.js';
import {
  normalizeAsset,
  normalizeBar,
  normalizeSnapshot,
  rankedSymbols,
  time,
  withoutOldTrade,
} from './alpacaPayloads.js';
import { openAlpacaStream, type AlpacaStreamOptions } from './alpacaStream.js';

/** Alpaca feeds: real-time IEX (free), all exchanges (paid), or all exchanges 15 minutes late. */
export const ALPACA_FEEDS = ['iex', 'sip', 'delayed_sip'] as const;
export type AlpacaFeed = (typeof ALPACA_FEEDS)[number];

/**
 * Where bar history begins, checked against Alpaca 2026-11-21: IEX stock history starts 2020-07-27, SIP
 * history 2016-01-04, crypto history 2021-01-01.
 */
const HISTORY_START: Record<AlpacaFeed, number> = {
  iex: Date.UTC(2020, 6, 27),
  sip: Date.UTC(2016, 0, 1),
  delayed_sip: Date.UTC(2016, 0, 1),
};
const CRYPTO_HISTORY_START = Date.UTC(2021, 0, 1);

/**
 * The free plan's limits. Paid plans raise them; the adapter never needs more. Alpaca's documentation speaks of 30
 * streamed symbols, but its streams count a symbol's trades and quotes separately (measured 2026-12-24).
 */
function freePlanLimits(feed: AlpacaFeed): ProviderLimits {
  return {
    requestsPerMinute: 200,
    streamSubscriptionsPerConnection: { stocks: 30, crypto: 30 },
    streamConnections: 1,
    historyStartMs: { stocks: HISTORY_START[feed], crypto: CRYPTO_HISTORY_START },
  };
}

// ** The SDK throttles itself to this many requests a minute, a margin below the plan's limit so retries fit.
const REQUESTS_PER_MINUTE = Math.floor(freePlanLimits('iex').requestsPerMinute * 0.9);
const REQUEST_TIMEOUT_MS = 10_000;
/** Recent SIP data is only available to paid plans, so delayed history ends this long ago. */
const SIP_DELAY_MS = 15 * 60_000;
/** Upper bound on bars kept per symbol, so a bad request can't fill memory. */
const MAX_BARS_PER_SYMBOL = 10_000;
/** The largest lists the screener returns per request (checked 2026-11-21). */
const MAX_MOVERS = 50;
const MAX_MOST_ACTIVE = 100;
/** Symbols per snapshot request. Alpaca answered 4,000 in one (checked 2026-12-24); half leaves the URL room. */
const MAX_SNAPSHOT_SYMBOLS = 2_000;

const FEED_LABELS: Record<AlpacaFeed, string> = {
  iex: 'Alpaca IEX',
  sip: 'Alpaca SIP',
  delayed_sip: 'Alpaca SIP (15-minute delay)',
};

const TIMEFRAMES: Record<BarTimeframe, ReturnType<typeof timeFrame>> = {
  '5Min': timeFrame(5, TimeFrameUnit.Minute),
  '15Min': timeFrame(15, TimeFrameUnit.Minute),
  '30Min': timeFrame(30, TimeFrameUnit.Minute),
  '1Hour': timeFrame(1, TimeFrameUnit.Hour),
  '1Day': timeFrame(1, TimeFrameUnit.Day),
  '1Week': timeFrame(1, TimeFrameUnit.Week),
  '1Month': timeFrame(1, TimeFrameUnit.Month),
};

export interface AlpacaProviderOptions {
  keyId: string;
  secret: string;
  feed: AlpacaFeed;
  /** Replaces the network, for tests. */
  fetchApi?: trading.FetchAPI;
  /** Replaces the stream addresses, for tests. */
  streamUrls?: AlpacaStreamOptions['urls'];
  /** Shortens the stream's reconnect backoff, for tests. */
  streamReconnect?: AlpacaStreamOptions['reconnect'];
  now?: () => number;
}

/** Stands in for a request that was skipped because no symbol needed it. */
const NO_RESULTS: Readonly<Record<string, unknown>> = {};

function chunks<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );
}

/** The adapter plus Alpaca's news, which shares its client and so its rate limit. */
export type AlpacaProvider = MarketDataProvider & { readonly news: NewsSource };

/**
 * The Alpaca adapter. It uses only market-data clients and the read-only assets API, so nothing it
 * holds can place orders. The assets API lives on the paper-trading host, which is why the app expects
 * paper-trading keys.
 */
export function createAlpacaProvider(options: AlpacaProviderOptions): AlpacaProvider {
  const now = options.now ?? Date.now;
  const limits = freePlanLimits(options.feed);
  const rest = {
    keyId: options.keyId,
    secret: options.secret,
    timeoutMs: REQUEST_TIMEOUT_MS,
    retry: { maxRetries: 2 },
    rateLimit: { maxRequests: REQUESTS_PER_MINUTE, intervalMs: 60_000 },
    fetchApi: options.fetchApi,
  };
  const data = new MarketDataClient(rest);
  const assets = new trading.AssetsApi(new trading.Configuration({ ...rest, paper: true }));
  const historyFeed = options.feed === 'delayed_sip' ? 'sip' : options.feed;
  const historyLagMs = options.feed === 'delayed_sip' ? SIP_DELAY_MS : 0;

  async function listAssets(assetClass: 'us_equity' | 'crypto'): Promise<Instrument[]> {
    const rows: unknown[] = await call(() => assets.getV2Assets({ status: 'active', assetClass }));
    return rows.flatMap((row) => normalizeAsset(row, assetClass === 'crypto') ?? []);
  }

  return {
    id: 'alpaca',
    news: createAlpacaNewsSource(data),
    limits,
    feedLabel: FEED_LABELS[options.feed],
    delayed: options.feed === 'delayed_sip',

    async listInstruments() {
      const [stocks, crypto] = await Promise.all([listAssets('us_equity'), listAssets('crypto')]);
      return [...stocks, ...crypto];
    },

    async getSnapshots(symbols) {
      const stocks = symbols.filter((s) => !isCryptoSymbol(s));
      const crypto = symbols.filter(isCryptoSymbol);
      const [stockMap, cryptoMap] = await Promise.all([
        Promise.all(
          chunks(stocks, MAX_SNAPSHOT_SYMBOLS).map((part) =>
            call(() => data.stocks.stockSnapshots({ symbols: part.join(','), feed: options.feed })),
          ),
        ).then((parts): Readonly<Record<string, unknown>> =>
          Object.fromEntries(parts.flatMap(Object.entries)),
        ),
        crypto.length === 0
          ? NO_RESULTS
          : call(() => data.crypto.cryptoSnapshots({ loc: 'us', symbols: crypto.join(',') })).then(
              (response) => response.snapshots,
            ),
      ]);
      return symbols.flatMap((symbol): ProviderSnapshot[] => {
        const raw: unknown = isCryptoSymbol(symbol) ? cryptoMap[symbol] : stockMap[symbol];
        if (raw === undefined) return [];
        const snapshot = normalizeSnapshot(symbol, raw);
        return [isCryptoSymbol(symbol) ? withoutOldTrade(snapshot, now()) : snapshot];
      });
    },

    async getBars(request: BarsRequest) {
      const timeframe = TIMEFRAMES[request.timeframe];
      const end = new Date(Math.min(request.end.getTime(), now() - historyLagMs));
      const pages = { maxPerSymbol: MAX_BARS_PER_SYMBOL };
      const stocks = request.symbols.filter((s) => !isCryptoSymbol(s));
      const crypto = request.symbols.filter(isCryptoSymbol);
      const [stockBars, cryptoBars] = await Promise.all([
        stocks.length === 0
          ? NO_RESULTS
          : call(() =>
              data.getStockBars(
                {
                  symbols: [...stocks],
                  timeframe,
                  start: request.start ?? new Date(limits.historyStartMs.stocks),
                  end,
                  adjustment: 'split',
                  feed: historyFeed,
                },
                pages,
              ),
            ),
        crypto.length === 0
          ? NO_RESULTS
          : call(() =>
              data.getCryptoBars(
                {
                  loc: 'us',
                  symbols: [...crypto],
                  timeframe,
                  start: request.start ?? new Date(limits.historyStartMs.crypto),
                  end,
                },
                pages,
              ),
            ),
      ]);
      const result = new Map<string, ProviderBar[]>();
      for (const symbol of request.symbols) {
        const raw: unknown = isCryptoSymbol(symbol) ? cryptoBars[symbol] : stockBars[symbol];
        if (!Array.isArray(raw)) continue;
        const bars = raw.flatMap((bar: unknown) => normalizeBar(bar) ?? []);
        if (bars.length > 0)
          result.set(
            symbol,
            bars.sort((a, b) => a.time - b.time),
          );
      }
      return result;
    },

    async getMovers(limit): Promise<ProviderMovers> {
      const [movers, active] = await Promise.all([
        call(() => data.screener.movers({ marketType: 'stocks', top: Math.min(limit, MAX_MOVERS) })),
        call(() => data.screener.mostActives({ by: 'volume', top: Math.min(limit, MAX_MOST_ACTIVE) })),
      ]);
      return {
        gainers: rankedSymbols(movers.gainers),
        losers: rankedSymbols(movers.losers),
        mostActive: rankedSymbols(active.mostActives),
        asOf: time(movers.lastUpdated) ?? now(),
      };
    },

    openStream(handlers) {
      return openAlpacaStream({
        data,
        feed: options.feed,
        handlers,
        urls: options.streamUrls,
        reconnect: options.streamReconnect,
      });
    },
  };
}
