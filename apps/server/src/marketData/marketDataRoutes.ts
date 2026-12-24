import { DEFAULT_SEARCH_LIMIT } from '@aperture/shared/instrumentSearch';
import type {
  HistoryResult,
  Instrument,
  InstrumentList,
  MarketDataStatus,
  MarketMovers,
  QuoteList,
  QuoteSummaryList,
  SparklineList,
} from '@aperture/shared/marketData';
import type { FastifyInstance } from 'fastify';
import { validateRequest } from '../http/validateRequest.js';
import {
  AllQuotesQuery,
  DEFAULT_MOVERS_LIMIT,
  HistoryQuery,
  InstrumentParams,
  InstrumentQuery,
  MoversQuery,
  SymbolsQuery,
} from './marketDataDtos.js';
import type { MarketDataService } from './marketDataService.js';

/**
 * Market-data endpoints. Crypto pairs travel URL-encoded in the path, e.g.
 * `GET /instruments/BTC%2FUSD/history?range=1M`, and plainly in query strings.
 */
export function registerMarketDataRoutes(app: FastifyInstance, marketData: MarketDataService): void {
  app.get<{ Querystring: InstrumentQuery }>(
    '/instruments',
    { preHandler: validateRequest({ query: InstrumentQuery }) },
    async (request): Promise<InstrumentList> => {
      const { q, assetClass, limit } = request.query;
      const instruments =
        q === undefined
          ? await marketData.listInstruments(assetClass, limit)
          : await marketData.searchInstruments(q, limit ?? DEFAULT_SEARCH_LIMIT, assetClass);
      return { instruments };
    },
  );

  app.get<{ Params: InstrumentParams }>(
    '/instruments/:symbol',
    { preHandler: validateRequest({ params: InstrumentParams }) },
    (request): Promise<Instrument> => marketData.getInstrument(request.params.symbol),
  );

  app.get<{ Params: InstrumentParams; Querystring: HistoryQuery }>(
    '/instruments/:symbol/history',
    { preHandler: validateRequest({ params: InstrumentParams, query: HistoryQuery }) },
    (request): Promise<HistoryResult> => marketData.getHistory(request.params.symbol, request.query.range),
  );

  app.get<{ Querystring: SymbolsQuery }>(
    '/quotes',
    { preHandler: validateRequest({ query: SymbolsQuery }) },
    async (request): Promise<QuoteList> => ({ quotes: await marketData.getQuotes(request.query.symbols) }),
  );

  app.get<{ Querystring: AllQuotesQuery }>(
    '/quotes/all',
    { preHandler: validateRequest({ query: AllQuotesQuery }) },
    async (request): Promise<QuoteSummaryList> => ({
      quotes: await marketData.getAllQuotes(request.query.assetClass),
    }),
  );

  app.get<{ Querystring: SymbolsQuery }>(
    '/sparklines',
    { preHandler: validateRequest({ query: SymbolsQuery }) },
    async (request): Promise<SparklineList> => ({
      sparklines: await marketData.getSparklines(request.query.symbols),
    }),
  );

  app.get<{ Querystring: MoversQuery }>(
    '/movers',
    { preHandler: validateRequest({ query: MoversQuery }) },
    (request): Promise<MarketMovers> => marketData.getMovers(request.query.limit ?? DEFAULT_MOVERS_LIMIT),
  );

  // ** Answers 200 even without API keys, like /health: the status itself says market data is off.
  app.get('/market-data/status', (_request, reply) =>
    reply.send(marketData.status() satisfies MarketDataStatus),
  );
}
