import type { AlertEvent } from '@aperture/shared/alerts';
import type { MarketDataStatus, Quote } from '@aperture/shared/marketData';
import type { RealtimeServerMessage } from '@aperture/shared/realtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeClient } from '../realtime';
import { createRealtimeClient } from './realtimeClient';

/** Stands in for the browser's WebSocket; the test plays the server. */
class FakeSocket extends EventTarget {
  static all: FakeSocket[] = [];
  static get current(): FakeSocket {
    return FakeSocket.all.at(-1)!;
  }
  readonly sent: unknown[] = [];
  closed = false;

  constructor(readonly url: string) {
    super();
    FakeSocket.all.push(this);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.closed = true;
  }
  receive(message: RealtimeServerMessage): void {
    this.receiveRaw(JSON.stringify(message));
  }
  receiveRaw(data: string): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
  drop(): void {
    this.dispatchEvent(new Event('close'));
  }
}

const channel = {
  state: 'connected',
  reconnectAttempt: 0,
  error: null,
  lastMessageAt: null,
  streamed: [],
} as const;
const STATUS: MarketDataStatus = {
  configured: true,
  feedName: 'Alpaca IEX',
  delayed: false,
  stocks: { ...channel, streamed: [] },
  crypto: { ...channel, streamed: [] },
  polled: [],
  lastPollAt: null,
  pollError: null,
};

const quote = (symbol: string, last: number, status: Quote['status'] = 'live'): Quote => ({
  symbol,
  last,
  bid: null,
  ask: null,
  bidSize: null,
  askSize: null,
  open: null,
  high: null,
  low: null,
  prevClose: null,
  volume: null,
  change: null,
  changePct: null,
  status,
  lastTradeAt: null,
  quoteAt: null,
  updatedAt: Date.now(),
});

let client: RealtimeClient;

function connect(): FakeSocket {
  client.connect();
  FakeSocket.current.receive({ type: 'status', status: STATUS });
  return FakeSocket.current;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  client = createRealtimeClient('ws://127.0.0.1:4100/realtime', () => 0);
});

afterEach(() => {
  client.disconnect();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('connecting', () => {
  it("counts as connected once the server's status arrives, then sends what the app wants", () => {
    client.setSubscriptions(['AAPL', 'btc/usd']);
    client.setFocus('AAPL');
    client.connect();
    expect(client.getConnection()).toMatchObject({ state: 'connecting', simulated: false });
    expect(FakeSocket.current.sent).toEqual([]);

    FakeSocket.current.receive({ type: 'status', status: STATUS });
    expect(client.getConnection()).toMatchObject({ state: 'connected', feedName: 'Alpaca IEX', error: null });
    expect(FakeSocket.current.sent).toEqual([
      { type: 'subscribe', symbols: ['AAPL', 'BTC/USD'] },
      { type: 'focus', symbol: 'AAPL' },
    ]);
  });

  it('is still connecting, not in an outage, while the server has not started yet', () => {
    client.connect();
    FakeSocket.current.drop();
    expect(client.getConnection()).toMatchObject({ state: 'connecting', reconnectAttempt: 1 });
    expect(client.getConnection().error).toMatch(/Check that it is running/);
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("shows the server's own feed problems while connected", () => {
    const socket = connect();
    socket.receive({ type: 'status', status: { ...STATUS, configured: false, feedName: null } });
    expect(client.getConnection()).toMatchObject({ state: 'connected', feedName: 'Aperture server' });
    expect(client.getConnection().error).toMatch(/no market data keys/);
  });
});

describe('a dropped connection', () => {
  it('marks quotes stale, retries, and asks for everything again', () => {
    const batches: (readonly Quote[])[] = [];
    client.onQuotes((quotes) => batches.push(quotes));
    client.setSubscriptions(['AAPL']);
    const first = connect();
    first.receive({ type: 'quotes', quotes: [quote('AAPL', 100)] });

    first.drop();
    expect(client.getConnection()).toMatchObject({ state: 'reconnecting', reconnectAttempt: 1 });
    expect(batches.at(-1)).toMatchObject([{ symbol: 'AAPL', last: 100, status: 'stale' }]);

    vi.advanceTimersByTime(1_000);
    const second = FakeSocket.current;
    expect(second).not.toBe(first);
    second.receive({ type: 'status', status: STATUS });
    expect(client.getConnection()).toMatchObject({ state: 'connected', reconnectAttempt: 0, error: null });
    expect(second.sent).toEqual([{ type: 'subscribe', symbols: ['AAPL'] }]);
  });

  it('waits longer after each failure, up to 30 seconds', () => {
    connect();
    const waits: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      FakeSocket.current.drop();
      waits.push(client.getConnection().nextRetryAt! - Date.now());
      vi.advanceTimersByTime(waits.at(-1)!);
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });

  it('stops retrying once disconnected', () => {
    connect().drop();
    client.disconnect();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(client.getConnection()).toMatchObject({ state: 'disconnected', nextRetryAt: null });
  });
});

describe('subscriptions', () => {
  it('sends only the difference, removals first', () => {
    client.setSubscriptions(['AAPL', 'MSFT']);
    const socket = connect();
    socket.sent.length = 0;
    client.setSubscriptions(['MSFT', 'NVDA']);
    client.setSubscriptions(['MSFT', 'NVDA']);
    expect(socket.sent).toEqual([
      { type: 'unsubscribe', symbols: ['AAPL'] },
      { type: 'subscribe', symbols: ['NVDA'] },
    ]);
  });

  it('drops quotes for symbols the app no longer wants', () => {
    const received: string[] = [];
    client.onQuotes((quotes) => received.push(...quotes.map((q) => q.symbol)));
    client.setSubscriptions(['AAPL']);
    const socket = connect();
    client.setSubscriptions(['MSFT']);
    socket.receive({ type: 'quotes', quotes: [quote('AAPL', 100), quote('MSFT', 200)] });
    expect(received).toEqual(['MSFT']);
  });
});

describe('messages', () => {
  it('delivers a repeated alert trigger once', () => {
    const triggers: AlertEvent[] = [];
    client.onAlert((event) => triggers.push(event));
    const socket = connect();
    const event = { id: 'e1', alertId: 'a1', symbol: 'AAPL' } as AlertEvent;
    socket.receive({ type: 'alert', event });
    socket.receive({ type: 'alert', event });
    expect(triggers).toEqual([event]);
  });

  it('passes on what the user saved in any window', () => {
    const received: unknown[] = [];
    client.onWatchlist((watchlist) => received.push(watchlist));
    client.onAlertDeleted((id) => received.push(id));
    const socket = connect();
    const watchlist = { symbols: ['AAPL'], updatedAt: '2026-12-24T15:00:00.000Z' };
    socket.receive({ type: 'watchlist', watchlist });
    socket.receive({ type: 'alertDeleted', id: 'a1' });
    expect(received).toEqual([watchlist, 'a1']);
  });

  it('survives a broken message and a failing listener', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const received: number[] = [];
    client.onQuotes(() => {
      throw new Error('broken listener');
    });
    client.onQuotes((quotes) => received.push(quotes.length));
    client.setSubscriptions(['AAPL']);
    const socket = connect();
    socket.receiveRaw('not json');
    socket.receive({ type: 'quotes', quotes: [quote('AAPL', 100)] });
    expect(received).toEqual([1]);
  });
});
