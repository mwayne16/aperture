import type { AlertEventList, PriceAlert } from '@aperture/shared/alerts';
import type { ApiErrorBody } from '@aperture/shared/errors';
import type { HealthResponse } from '@aperture/shared/health';
import type { NewsList } from '@aperture/shared/news';
import { REALTIME_PATH } from '@aperture/shared/realtime';
import type { Watchlist } from '@aperture/shared/watchlist';
import type { FastifyInstance } from 'fastify';
import type { AddressInfo } from 'node:net';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { POLL_INTERVAL_MS } from './marketData/liveMarketData.js';
import { openTestDatabase, resetDatabase, testConfig } from './test/database.js';
import { FakeNewsSource, newsArticle } from './test/fakeNewsSource.js';
import { FakeProvider, snapshot } from './test/fakeProvider.js';
import { FaultyProxy } from './test/faultyProxy.js';
import { RealtimeTestClient } from './test/realtimeClient.js';

/** Long enough for a healthy request, short enough to wait for in a test. */
const REQUEST_TIMEOUT_MS = 1_000;

let proxy: FaultyProxy;
let dataSource: DataSource;
let provider: FakeProvider;
let app: FastifyInstance;
let client: RealtimeTestClient;
let logged: string[];
let tradeTime: number;

const get = (url: string) => app.inject({ method: 'GET', url });
const addSymbol = (symbol: string) =>
  app.inject({ method: 'POST', url: '/watchlist/symbols', payload: { symbol } });

function trade(symbol: string, price: number): void {
  tradeTime += 1_000;
  provider.stream?.handlers.onTrade({ symbol, price, time: tradeTime });
}

beforeAll(async () => {
  proxy = await FaultyProxy.start(inject('databaseUrl'));
  dataSource = await openTestDatabase(proxy.url);
});

afterAll(async () => {
  await dataSource.destroy();
  await proxy.cut();
});

beforeEach(async () => {
  await resetDatabase(dataSource);
  provider = new FakeProvider();
  for (const symbol of ['AAPL', 'MSFT', 'NVDA']) provider.snapshots.set(symbol, snapshot(symbol));
  const news = new FakeNewsSource();
  news.articles = [newsArticle(Date.now(), { symbols: ['AAPL'] })];
  logged = [];
  app = buildApp(
    { config: testConfig, dataSource, marketData: provider, news },
    { logStream: { write: (line) => logged.push(line) }, requestTimeoutMs: REQUEST_TIMEOUT_MS },
  );
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  client = await RealtimeTestClient.open(`ws://127.0.0.1:${String(port)}${REALTIME_PATH}`);
  tradeTime = Date.now();
});

afterEach(async () => {
  await proxy.restore();
  client.close();
  await app.close();
});

const messages = () => logged.map((line) => (JSON.parse(line) as { msg: string }).msg);

describe('while PostgreSQL is down', () => {
  it('answers UNAVAILABLE, then works again without a restart', async () => {
    expect((await addSymbol('AAPL')).statusCode).toBe(200);
    await proxy.cut();

    const health = await get('/health');
    expect(health.statusCode).toBe(503);
    expect(health.json<HealthResponse>().database).toBe('down');
    for (const response of [await get('/watchlist'), await get('/alerts'), await addSymbol('MSFT')]) {
      expect(response.statusCode).toBe(503);
      expect(response.json<ApiErrorBody>().error.code).toBe('UNAVAILABLE');
    }

    await proxy.restore();
    expect((await get('/watchlist')).json<Watchlist>().symbols).toEqual(['AAPL']);
    expect((await addSymbol('MSFT')).statusCode).toBe(200);
    expect((await get('/health')).statusCode).toBe(200);
  });

  it('still streams prices for a symbol opened during the outage, and serves news', async () => {
    await addSymbol('AAPL');
    await vi.waitFor(() => {
      expect(provider.stream?.subscriptions.at(-1)?.stocks).toEqual(['AAPL']);
    });
    await proxy.cut();

    client.send({ type: 'subscribe', symbols: ['NVDA'] });
    await vi.waitFor(() => {
      expect(provider.stream?.subscriptions.at(-1)?.stocks).toEqual(['AAPL', 'NVDA']);
    });
    await vi.waitFor(() => {
      expect(client.all('quotes').flatMap((m) => m.quotes)).toContainEqual(
        expect.objectContaining({ symbol: 'NVDA', last: 101 }),
      );
    });
    expect((await get('/news')).json<NewsList>().news).toHaveLength(1);
    expect(messages()).toContain('Could not read the watchlist; using the last known symbols');
  });

  it('fires an alert once when its price is still past the target after the outage', async () => {
    const alert = (
      await app.inject({
        method: 'POST',
        url: '/alerts',
        payload: { symbol: 'AAPL', condition: 'above', targetPrice: 200, tag: 'buy' },
      })
    ).json<PriceAlert>();
    // ** The alert reaches the live prices in the background.
    await vi.waitFor(() => {
      expect(provider.stream?.subscriptions.at(-1)?.stocks).toEqual(['AAPL']);
    });
    await proxy.cut();
    for (const price of [201, 202, 203]) {
      trade('AAPL', price);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(client.all('alert')).toHaveLength(0);

    await proxy.restore();
    trade('AAPL', 204);
    const { event } = await client.next('alert');
    expect(event).toMatchObject({ alertId: alert.id, price: 204 });
    trade('AAPL', 205);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await get('/alerts/events')).json<AlertEventList>().events).toHaveLength(1);
    expect(client.all('alert')).toHaveLength(1);
  });
});

describe('while PostgreSQL is frozen', () => {
  it('answers within the time limit, and works again once it responds', async () => {
    await addSymbol('AAPL');
    proxy.freeze();
    const started = Date.now();
    const [health, watchlist] = await Promise.all([get('/health'), get('/watchlist')]);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(health.statusCode).toBe(503);
    expect(watchlist.statusCode).toBe(503);
    expect(watchlist.json<ApiErrorBody>().error.code).toBe('UNAVAILABLE');

    await proxy.restore();
    await vi.waitFor(async () => {
      expect((await get('/watchlist')).json<Watchlist>().symbols).toEqual(['AAPL']);
    });
    expect((await get('/health')).statusCode).toBe(200);
  });
});

it('keeps a realtime connection open past the request time limit', async () => {
  await new Promise((resolve) => setTimeout(resolve, REQUEST_TIMEOUT_MS + 500));
  client.send({ type: 'subscribe', symbols: ['MSFT'] });
  await vi.waitFor(() => {
    expect(client.all('quotes').flatMap((m) => m.quotes.map((quote) => quote.symbol))).toContain('MSFT');
  });
  expect(client.closeCode).toBeNull();
});

it('picks up saved symbols it could not read when the server started', async () => {
  await addSymbol('AAPL');
  await app.close();
  await proxy.cut();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    provider = new FakeProvider();
    provider.snapshots.set('AAPL', snapshot('AAPL'));
    app = buildApp({ config: testConfig, dataSource, marketData: provider }, { logger: false });
    await app.listen({ host: '127.0.0.1', port: 0 });
    await vi.waitFor(() => {
      expect(provider.stream?.subscriptions).toEqual([{ stocks: [], crypto: [] }]);
    });
    await proxy.restore();
    vi.advanceTimersByTime(POLL_INTERVAL_MS);
    await vi.waitFor(() => {
      expect(provider.stream?.subscriptions.at(-1)?.stocks).toEqual(['AAPL']);
    });
  } finally {
    vi.useRealTimers();
  }
});
