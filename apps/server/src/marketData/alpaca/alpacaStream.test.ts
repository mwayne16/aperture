import { mockFetch } from '@alpacahq/alpaca-trade-api/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAlpacaStream } from '../../test/fakeAlpacaStream.js';
import type {
  LiveQuote,
  LiveTrade,
  MarketDataProvider,
  MarketStream,
  StreamChannel,
  StreamStatus,
  Subscriptions,
} from '../provider.js';
import { planSubscriptions } from '../streamPlan.js';
import { createAlpacaProvider } from './alpacaProvider.js';

const KEY_ID = 'PKSTREAMTEST00000000';
const SECRET = 'stream-secret-that-must-never-show';
const AT = new Date('2026-11-16T15:30:00.123Z');

let stocks: FakeAlpacaStream;
let crypto: FakeAlpacaStream;
let provider: MarketDataProvider;
let stream: MarketStream;
let statuses: StreamStatus[];
let trades: LiveTrade[];
let quotes: LiveQuote[];
let confirmed: ({ channel: StreamChannel } & Subscriptions)[];

function open(maxAttempts = 2, keepAlive: { pingMs?: number; pongMs?: number } = {}): MarketStream {
  provider = createAlpacaProvider({
    keyId: KEY_ID,
    secret: SECRET,
    feed: 'iex',
    fetchApi: mockFetch([]),
    streamUrls: { stocks: stocks.url, crypto: crypto.url },
    streamReconnect: { maxAttempts, initialMs: 10, maxMs: 20, ...keepAlive },
  });
  stream = provider.openStream({
    onTrade: (trade) => trades.push(trade),
    onQuote: (quote) => quotes.push(quote),
    onStatus: (status) => statuses.push(status),
    onSubscribed: (channel, subscriptions) => confirmed.push({ channel, ...subscriptions }),
  });
  return stream;
}

/** Trades and quotes for each of these symbols. */
const both = (stocks: string[], crypto: string[] = []): Record<StreamChannel, Subscriptions> => ({
  stocks: { trades: stocks, quotes: stocks },
  crypto: { trades: crypto, quotes: crypto },
});
const states = (channel: StreamChannel) => statuses.filter((s) => s.channel === channel).map((s) => s.state);
const lastStatus = (channel: StreamChannel) => statuses.filter((s) => s.channel === channel).at(-1);

beforeEach(async () => {
  [stocks, crypto] = await Promise.all([FakeAlpacaStream.start(), FakeAlpacaStream.start()]);
  statuses = [];
  trades = [];
  quotes = [];
  confirmed = [];
});

afterEach(async () => {
  stream.close();
  await Promise.all([stocks.stop(), crypto.stop()]);
});

describe('Alpaca stream: connecting', () => {
  it('connects a channel on its first symbols, signs in, and confirms what Alpaca acknowledged', async () => {
    open().setSubscriptions(both(['AAPL', 'MSFT']));
    await vi.waitFor(() => {
      expect(confirmed).toContainEqual({
        channel: 'stocks',
        trades: ['AAPL', 'MSFT'],
        quotes: ['AAPL', 'MSFT'],
      });
    });
    expect(stocks.received[0]).toEqual({ action: 'auth', key: KEY_ID, secret: SECRET });
    expect(stocks.received[1]).toEqual({
      action: 'subscribe',
      trades: ['AAPL', 'MSFT'],
      quotes: ['AAPL', 'MSFT'],
    });
    expect(states('stocks')).toEqual(['connecting', 'connected']);
    // No crypto symbols, so the crypto connection is never opened.
    expect(crypto.connections).toBe(0);
  });

  it('sends only the difference when the symbols change', async () => {
    open().setSubscriptions(both(['AAPL', 'MSFT']));
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('connected');
    });
    stream.setSubscriptions(both(['MSFT', 'NVDA'], ['BTC/USD']));
    await vi.waitFor(() => {
      expect(confirmed).toContainEqual({
        channel: 'stocks',
        trades: ['MSFT', 'NVDA'],
        quotes: ['MSFT', 'NVDA'],
      });
    });
    expect(stocks.received.slice(2)).toEqual([
      { action: 'unsubscribe', trades: ['AAPL'] },
      { action: 'unsubscribe', quotes: ['AAPL'] },
      { action: 'subscribe', trades: ['NVDA'] },
      { action: 'subscribe', quotes: ['NVDA'] },
    ]);
    await vi.waitFor(() => {
      expect(confirmed).toContainEqual({ channel: 'crypto', trades: ['BTC/USD'], quotes: ['BTC/USD'] });
    });
  });

  it('streams a full watchlist within the limit of the free plan', async () => {
    stocks.subscriptionLimit = 30;
    const watchlist = Array.from({ length: 30 }, (_, i) => `S${String(i)}`);
    open();
    const plan = planSubscriptions(
      { watchlist, focus: ['S0'], alerts: ['AAPL'], viewed: ['MSFT'] },
      provider.limits.streamSubscriptionsPerConnection,
    );
    stream.setSubscriptions(plan.streamed);
    await vi.waitFor(() => {
      expect(confirmed).toEqual([{ channel: 'stocks', trades: watchlist, quotes: [] }]);
    });
    expect(lastStatus('stocks')).toMatchObject({ state: 'connected', error: null });
  });

  it('streams bid and ask for some symbols only, and swaps them within the limit', async () => {
    stocks.subscriptionLimit = 3;
    open().setSubscriptions({ ...both([]), stocks: { trades: ['AAPL', 'MSFT'], quotes: ['AAPL'] } });
    await vi.waitFor(() => {
      expect(confirmed.at(-1)).toEqual({ channel: 'stocks', trades: ['AAPL', 'MSFT'], quotes: ['AAPL'] });
    });
    stream.setSubscriptions({ ...both([]), stocks: { trades: ['AAPL', 'NVDA'], quotes: ['NVDA'] } });
    await vi.waitFor(() => {
      expect(confirmed.at(-1)).toEqual({ channel: 'stocks', trades: ['AAPL', 'NVDA'], quotes: ['NVDA'] });
    });
    expect(statuses.map((s) => s.error)).toEqual([null, null]);
  });

  it('confirms only what Alpaca accepted, and says why it refused more until everything fits again', async () => {
    stocks.subscriptionLimit = 4;
    open().setSubscriptions(both(['AAPL', 'MSFT']));
    await vi.waitFor(() => {
      expect(confirmed.at(-1)?.trades).toEqual(['AAPL', 'MSFT']);
    });
    stream.setSubscriptions(both(['AAPL', 'MSFT', 'NVDA']));
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.error).not.toBeNull();
    });
    expect(confirmed.at(-1)?.trades).toEqual(['AAPL', 'MSFT']);
    expect(lastStatus('stocks')).toMatchObject({
      state: 'connected',
      error: 'Alpaca refused more symbols than the plan allows on one connection.',
    });
    await vi.waitFor(() => {
      // The live service repeats this every round, so a refused symbol gets the room another one leaves.
      stream.setSubscriptions(both(['AAPL', 'NVDA']));
      expect(lastStatus('stocks')).toMatchObject({ state: 'connected', error: null });
    });
    expect(confirmed.at(-1)).toEqual({
      channel: 'stocks',
      trades: ['AAPL', 'NVDA'],
      quotes: ['AAPL', 'NVDA'],
    });
  });
});

describe('Alpaca stream: ticks', () => {
  it('passes on checked trades and quotes and drops malformed ones', async () => {
    open().setSubscriptions(both(['AAPL']));
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('connected');
    });
    stocks.trade('AAPL', -5, AT);
    stocks.trade('AAPL', 101.25, 'not a time');
    stocks.trade('AAPL', 101.5, AT);
    stocks.quote('AAPL', 0, 101.6, AT);
    await vi.waitFor(() => {
      expect(quotes).toHaveLength(1);
    });
    expect(trades).toEqual([{ symbol: 'AAPL', price: 101.5, time: AT.getTime() }]);
    expect(quotes).toEqual([
      { symbol: 'AAPL', bid: null, bidSize: null, ask: 101.6, askSize: 3, time: AT.getTime() },
    ]);
  });
});

describe('Alpaca stream: failures', () => {
  it('reconnects after a drop and subscribes everything again', async () => {
    open().setSubscriptions(both(['AAPL', 'MSFT']));
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('connected');
    });
    stocks.dropConnections();
    await vi.waitFor(() => {
      expect(stocks.connections).toBe(2);
    });
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('connected');
    });
    expect(states('stocks')).toEqual([
      'connecting',
      'connected',
      'reconnecting',
      'reconnecting',
      'connected',
    ]);
    expect(statuses.find((s) => s.state === 'reconnecting')?.reconnectAttempt).toBe(1);
    expect(stocks.received.filter((m) => m.action === 'subscribe').at(-1)).toEqual({
      action: 'subscribe',
      trades: ['AAPL', 'MSFT'],
      quotes: ['AAPL', 'MSFT'],
    });
  });

  it('replaces a connection that stays open but stops answering', async () => {
    open(2, { pingMs: 100, pongMs: 50 }).setSubscriptions(both(['AAPL']));
    await vi.waitFor(() => {
      expect(confirmed).toHaveLength(1);
    });
    stocks.goSilent();
    await vi.waitFor(
      () => {
        expect(stocks.connections).toBe(2);
        expect(confirmed).toHaveLength(2);
      },
      { timeout: 5_000 },
    );
    expect(states('stocks')).toContain('reconnecting');
    expect(lastStatus('stocks')?.state).toBe('connected');
  });

  it('stops for good when Alpaca rejects the keys', async () => {
    stocks.authReply = { code: 402, msg: 'auth failed' };
    open().setSubscriptions(both(['AAPL']));
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('disconnected');
    });
    expect(lastStatus('stocks')).toEqual({
      channel: 'stocks',
      state: 'disconnected',
      reconnectAttempt: 0,
      error: 'Alpaca rejected the API keys.',
      retryable: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stocks.connections).toBe(1);
  });

  it('gives up after its attempts when another connection holds the keys, and can be started again', async () => {
    stocks.authReply = { code: 406, msg: 'connection limit exceeded' };
    open(2).setSubscriptions(both(['AAPL']));
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('disconnected');
    });
    expect(stocks.connections).toBe(3);
    expect(lastStatus('stocks')).toMatchObject({ state: 'disconnected', retryable: true });
    expect(lastStatus('stocks')?.error).toBe(
      'Another connection is already using these Alpaca keys; the plan allows one per feed. Stop the other server ' +
        'or app. Stopped retrying after 2 attempts.',
    );

    stocks.authReply = 'ok';
    stream.reconnect();
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('connected');
    });
    await vi.waitFor(() => {
      expect(confirmed.at(-1)?.trades).toEqual(['AAPL']);
    });
  });

  it('connects again when symbols arrive for a channel that had given up', async () => {
    stocks.authReply = { code: 406, msg: 'connection limit exceeded' };
    open(1).setSubscriptions(both(['AAPL']));
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('disconnected');
    });
    stream.setSubscriptions(both([]));
    stocks.authReply = 'ok';
    stream.setSubscriptions(both(['MSFT']));
    await vi.waitFor(() => {
      expect(confirmed.at(-1)).toEqual({ channel: 'stocks', trades: ['MSFT'], quotes: ['MSFT'] });
    });
    expect(lastStatus('stocks')?.state).toBe('connected');
  });

  it('never reports the keys in a status', async () => {
    stocks.authReply = { code: 402, msg: `auth failed for ${KEY_ID}` };
    open().setSubscriptions(both(['AAPL']));
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('disconnected');
    });
    const reported = JSON.stringify(statuses);
    expect(reported).not.toContain(KEY_ID);
    expect(reported).not.toContain(SECRET);
  });

  it('reports a deliberate close without an error and does not reconnect', async () => {
    open().setSubscriptions(both(['AAPL']));
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('connected');
    });
    stream.close();
    await vi.waitFor(() => {
      expect(lastStatus('stocks')?.state).toBe('disconnected');
    });
    expect(lastStatus('stocks')?.error).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stocks.connections).toBe(1);
  });
});
