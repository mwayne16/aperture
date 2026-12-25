import { MAX_SYMBOLS_PER_REQUEST } from '@aperture/shared/marketData';
import { normalizeSymbol } from '@aperture/shared/symbols';
import { api } from '../../data/dataLayer';

/**
 * One-day closing prices per symbol for sparklines. Every list that draws the same symbol shares one
 * request and one result. Results expire after a few minutes; failures and empty results are never
 * kept, so the next sparkline that needs the symbol asks again.
 */

export const SPARKLINE_TTL_MS = 5 * 60_000;

type Closes = readonly number[];

interface SparklineCacheOptions {
  fetchCloses: (symbol: string) => Promise<Closes>;
  ttlMs?: number;
  now?: () => number;
}

export interface SparklineCache {
  /** Fresh closes for `symbol`, or undefined. Never starts a request. */
  peek(symbol: string): Closes | undefined;
  /** Fresh closes from the cache, else the request in flight for the symbol, else a new request. */
  load(symbol: string): Promise<Closes>;
  /** Forgets everything. Requests already in flight finish without filling the cache. */
  clear(): void;
}

export function createSparklineCache({
  fetchCloses,
  ttlMs = SPARKLINE_TTL_MS,
  now = () => Date.now(),
}: SparklineCacheOptions): SparklineCache {
  const entries = new Map<string, { closes: Closes; expiresAt: number }>();
  const pending = new Map<string, Promise<Closes>>();
  let generation = 0;

  function fresh(key: string): Closes | undefined {
    const entry = entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt > now()) return entry.closes;
    entries.delete(key);
    return undefined;
  }

  return {
    peek: (symbol) => fresh(normalizeSymbol(symbol)),

    load(symbol) {
      const key = normalizeSymbol(symbol);
      const cached = fresh(key);
      if (cached) return Promise.resolve(cached);
      const inFlight = pending.get(key);
      if (inFlight) return inFlight;

      const startedIn = generation;
      const request = fetchCloses(key).then(
        (closes) => {
          if (startedIn !== generation) return closes;
          pending.delete(key);
          if (closes.length > 0) entries.set(key, { closes, expiresAt: now() + ttlMs });
          return closes;
        },
        (error: unknown) => {
          if (startedIn === generation) pending.delete(key);
          throw error;
        },
      );
      pending.set(key, request);
      return request;
    },

    clear() {
      generation += 1;
      entries.clear();
      pending.clear();
    },
  };
}

/** How long to collect symbols before asking, so a table's price lines share one request. */
const BATCH_WINDOW_MS = 20;

interface Waiting {
  resolve: (closes: Closes) => void;
  reject: (error: unknown) => void;
}

/** Turns single-symbol loads into requests for up to `MAX_SYMBOLS_PER_REQUEST` symbols each. */
function batchCloses(
  fetchMany: (symbols: readonly string[]) => Promise<readonly { symbol: string; closes: Closes }[]>,
): (symbol: string) => Promise<Closes> {
  let waiting = new Map<string, Waiting>();

  async function send(batch: ReadonlyMap<string, Waiting>): Promise<void> {
    try {
      const answers = new Map((await fetchMany([...batch.keys()])).map((a) => [a.symbol, a.closes]));
      for (const [symbol, { resolve }] of batch) resolve(answers.get(symbol) ?? []);
    } catch (error) {
      for (const { reject } of batch.values()) reject(error);
    }
  }

  function flush(): void {
    const all = [...waiting];
    waiting = new Map();
    for (let i = 0; i < all.length; i += MAX_SYMBOLS_PER_REQUEST) {
      void send(new Map(all.slice(i, i + MAX_SYMBOLS_PER_REQUEST)));
    }
  }

  return (symbol) =>
    new Promise((resolve, reject) => {
      if (waiting.size === 0) setTimeout(flush, BATCH_WINDOW_MS);
      waiting.set(symbol, { resolve, reject });
    });
}

/** The app's sparkline cache. */
export const sparklineCache = createSparklineCache({
  fetchCloses: batchCloses((symbols) => api.getSparklines(symbols)),
});
