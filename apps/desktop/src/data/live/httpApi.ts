import type { AlertEventList, AlertList } from '@aperture/shared/alerts';
import { API_ERROR_CODES, type ApiErrorBody } from '@aperture/shared/errors';
import type { InstrumentList, QuoteList, QuoteSummaryList, SparklineList } from '@aperture/shared/marketData';
import type { NewsList } from '@aperture/shared/news';
import { ApiError, isApiError, type MarketApi } from '../api';

/** Longer than the server's own provider timeouts, so its answer normally arrives first. */
const REQUEST_TIMEOUT_MS = 20_000;

type Query = Record<string, string | number | undefined>;

interface RequestOptions {
  query?: Query;
  body?: unknown;
  signal?: AbortSignal | undefined;
}

/**
 * The server's HTTP API. Every failure is an `ApiError`: the server's own code and message when it answered,
 * UNAVAILABLE when it couldn't be reached in time, and ABORTED when the caller cancelled.
 */
export function createHttpApi(baseUrl: string): MarketApi {
  async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const { query = {}, body, signal } = options;
    const url = new URL(path, baseUrl);
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }

    const controller = new AbortController();
    const cancel = () => {
      controller.abort();
    };
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method,
        signal: controller.signal,
        ...(body === undefined
          ? {}
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      if (!response.ok) throw await errorFrom(response);
      return (response.status === 204 ? undefined : await response.json()) as T;
    } catch (error) {
      if (isApiError(error)) throw error;
      if (signal?.aborted) throw new ApiError('ABORTED', 'The request was cancelled.', 499);
      if (error instanceof SyntaxError) throw unexpectedAnswer(502);
      throw new ApiError(
        'UNAVAILABLE',
        controller.signal.aborted
          ? 'The Aperture server took too long to answer.'
          : "Can't reach the Aperture server. Check that it is running.",
        503,
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  const symbolPath = (symbol: string) => encodeURIComponent(symbol);

  return {
    getWatchlist: () => request('GET', '/watchlist'),
    addSymbol: (symbol) => request('POST', '/watchlist/symbols', { body: { symbol } }),
    removeSymbol: (symbol) => request('DELETE', `/watchlist/symbols/${symbolPath(symbol)}`),
    reorderSymbols: (symbols) => request('PUT', '/watchlist/order', { body: { symbols } }),

    listAlerts: async () => (await request<AlertList>('GET', '/alerts')).alerts,
    createAlert: (input) => request('POST', '/alerts', { body: input }),
    updateAlert: (id, input) => request('PATCH', `/alerts/${encodeURIComponent(id)}`, { body: input }),
    deleteAlert: (id) => request('DELETE', `/alerts/${encodeURIComponent(id)}`),
    listAlertEvents: async (limit) =>
      (await request<AlertEventList>('GET', '/alerts/events', { query: { limit } })).events,

    async searchInstruments(query, limit) {
      const q = query.trim();
      // ** Without a query the server lists every instrument, which is not what an empty search means.
      if (q === '') return [];
      return (await request<InstrumentList>('GET', '/instruments', { query: { q, limit } })).instruments;
    },
    async getInstrument(symbol) {
      try {
        return await request('GET', `/instruments/${symbolPath(symbol)}`);
      } catch (error) {
        if (isApiError(error) && error.code === 'NOT_FOUND') return null;
        throw error;
      }
    },
    getHistory: (symbol, range, signal) =>
      request('GET', `/instruments/${symbolPath(symbol)}/history`, { query: { range }, signal }),
    listInstruments: async (assetClass) =>
      (await request<InstrumentList>('GET', '/instruments', { query: { assetClass } })).instruments,

    async getSnapshots(symbols) {
      if (symbols.length === 0) return [];
      return (await request<QuoteList>('GET', '/quotes', { query: { symbols: symbols.join(',') } })).quotes;
    },
    getAllQuotes: async (assetClass) =>
      (await request<QuoteSummaryList>('GET', '/quotes/all', { query: { assetClass } })).quotes,
    async getSparklines(symbols) {
      if (symbols.length === 0) return [];
      const query = { symbols: symbols.join(',') };
      return (await request<SparklineList>('GET', '/sparklines', { query })).sparklines;
    },
    getMovers: (limit) => request('GET', '/movers', { query: { limit } }),
    getNews: async ({ symbols, limit } = {}) =>
      (await request<NewsList>('GET', '/news', { query: { symbols: symbols?.join(','), limit } })).news,
  };
}

function unexpectedAnswer(status: number): ApiError {
  return new ApiError('INTERNAL', `The server sent an unexpected answer (HTTP ${String(status)}).`, status);
}

/** The server's error envelope as an ApiError. Anything else answering on the port gets a plain message. */
async function errorFrom(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as Partial<ApiErrorBody> | null;
  const error = body?.error;
  if (error === undefined || !API_ERROR_CODES.includes(error.code)) return unexpectedAnswer(response.status);
  return new ApiError(error.code, error.message, response.status, error.details);
}
