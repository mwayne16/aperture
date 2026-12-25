import type { Quote } from '@aperture/shared/marketData';
import { describe, expect, it } from 'vitest';
import type { ConnectionInfo } from '../../data/realtime';
import { INITIAL_CONNECTION } from '../../data/connectionStore';
import {
  connectionNotice,
  flashDirection,
  flashIsDue,
  moveSymbol,
  neighborAfterRemoval,
  quoteDataTime,
  quoteStatusView,
  rangePosition,
  retryCountdown,
} from './marketModel';

const SYMBOLS = ['AAPL', 'MSFT', 'NVDA'];

describe('moveSymbol', () => {
  it('moves a symbol one place up or down', () => {
    expect(moveSymbol(SYMBOLS, 'MSFT', -1)).toEqual(['MSFT', 'AAPL', 'NVDA']);
    expect(moveSymbol(SYMBOLS, 'MSFT', 1)).toEqual(['AAPL', 'NVDA', 'MSFT']);
  });

  it('returns null at the ends and for a symbol not in the list', () => {
    expect(moveSymbol(SYMBOLS, 'AAPL', -1)).toBeNull();
    expect(moveSymbol(SYMBOLS, 'NVDA', 1)).toBeNull();
    expect(moveSymbol(SYMBOLS, 'TSLA', 1)).toBeNull();
  });

  it('does not change the input list', () => {
    const symbols = [...SYMBOLS];
    moveSymbol(symbols, 'AAPL', 1);
    expect(symbols).toEqual(SYMBOLS);
  });
});

describe('rangePosition', () => {
  it('places a price between the low and the high', () => {
    expect(rangePosition(100, 110, 100)).toBe(0);
    expect(rangePosition(100, 110, 107.5)).toBe(0.75);
    expect(rangePosition(100, 110, 110)).toBe(1);
  });

  it('clamps a price outside the range to the nearest end', () => {
    expect(rangePosition(100, 110, 95)).toBe(0);
    expect(rangePosition(100, 110, 120)).toBe(1);
  });

  it('puts the price in the middle of a flat day', () => {
    expect(rangePosition(100, 100, 100)).toBe(0.5);
  });

  it('has no position without a usable range', () => {
    expect(rangePosition(null, 110, 105)).toBeNull();
    expect(rangePosition(100, undefined, 105)).toBeNull();
    expect(rangePosition(100, 110, null)).toBeNull();
    expect(rangePosition(110, 100, 105)).toBeNull();
    expect(rangePosition(100, Number.NaN, 105)).toBeNull();
  });
});

describe('neighborAfterRemoval', () => {
  it('prefers the next row, then the previous one', () => {
    expect(neighborAfterRemoval(SYMBOLS, 'MSFT')).toBe('NVDA');
    expect(neighborAfterRemoval(SYMBOLS, 'NVDA')).toBe('MSFT');
  });

  it('returns null when the list will be empty or the symbol is missing', () => {
    expect(neighborAfterRemoval(['AAPL'], 'AAPL')).toBeNull();
    expect(neighborAfterRemoval(SYMBOLS, 'TSLA')).toBeNull();
  });
});

describe('flashIsDue', () => {
  it('allows the first flash and then one per two seconds of trade time', () => {
    expect(flashIsDue(null, 1000)).toBe(true);
    expect(flashIsDue(1000, 2999)).toBe(false);
    expect(flashIsDue(1000, 3000)).toBe(true);
    expect(flashIsDue(1000, null)).toBe(true);
  });
});

describe('flashDirection', () => {
  it('flashes up or down only when a known price changes', () => {
    expect(flashDirection(10, 10.01)).toBe('up');
    expect(flashDirection(10, 9.99)).toBe('down');
    expect(flashDirection(10, 10)).toBeNull();
    expect(flashDirection(null, 10)).toBeNull();
    expect(flashDirection(10, null)).toBeNull();
  });
});

function quote(patch: Partial<Quote> = {}): Quote {
  return {
    symbol: 'AAPL',
    last: 100,
    lastTradeAt: 1_000,
    bid: 99.9,
    bidSize: 100,
    ask: 100.1,
    askSize: 100,
    quoteAt: 2_000,
    open: 99,
    high: 101,
    low: 98,
    prevClose: 99,
    volume: 1_000_000,
    change: 1,
    changePct: 1.01,
    status: 'live',
    updatedAt: 3_000,
    ...patch,
  };
}

describe('quoteStatusView', () => {
  it('labels every data status and greys stale and unavailable values', () => {
    expect(quoteStatusView(quote({ status: 'live' }), 'connected')).toEqual({
      label: 'Live',
      tone: 'gain',
      dimmed: false,
    });
    expect(quoteStatusView(quote({ status: 'delayed' }), 'connected')).toMatchObject({
      label: 'Delayed',
      dimmed: false,
    });
    expect(quoteStatusView(quote({ status: 'stale' }), 'reconnecting')).toMatchObject({
      label: 'Stale',
      tone: 'warning',
      dimmed: true,
    });
    expect(quoteStatusView(quote({ status: 'unavailable' }), 'connected')).toMatchObject({
      label: 'Unavailable',
      dimmed: true,
    });
  });

  it('waits for a first quote while connected, and reports no data while disconnected', () => {
    expect(quoteStatusView(undefined, 'connecting').label).toBe('Waiting');
    expect(quoteStatusView(undefined, 'connected').label).toBe('Waiting');
    expect(quoteStatusView(undefined, 'reconnecting').label).toBe('No data');
    expect(quoteStatusView(undefined, 'disconnected').label).toBe('No data');
  });
});

describe('quoteDataTime', () => {
  it('uses the last trade time, then the quote time', () => {
    expect(quoteDataTime(quote())).toBe(1_000);
    expect(quoteDataTime(quote({ lastTradeAt: null }))).toBe(2_000);
    expect(quoteDataTime(quote({ lastTradeAt: null, quoteAt: null }))).toBeNull();
    expect(quoteDataTime(undefined)).toBeNull();
  });
});

function connection(patch: Partial<ConnectionInfo>): ConnectionInfo {
  return { ...INITIAL_CONNECTION, ...patch };
}

describe('connectionNotice', () => {
  it('shows nothing while connected', () => {
    expect(connectionNotice(connection({ state: 'connected', lastMessageAt: 1 }))).toBeNull();
  });

  it('shows nothing during the first connect, before any price could be stale', () => {
    expect(connectionNotice(INITIAL_CONNECTION)).toBeNull();
    expect(connectionNotice(connection({ state: 'connecting' }))).toBeNull();
  });

  it('warns that prices may be stale while reconnecting, with the reason and retry time', () => {
    const notice = connectionNotice(
      connection({
        state: 'reconnecting',
        reconnectAttempt: 2,
        nextRetryAt: 5_000,
        error: 'Simulated outage.',
      }),
    );
    expect(notice?.title).toMatch(/lost\. Prices may be stale/);
    expect(notice?.detail).toBe('Simulated outage.');
    expect(notice?.retryAt).toBe(5_000);
  });

  it('warns once the feed has gone away after working', () => {
    expect(connectionNotice(connection({ state: 'disconnected', lastMessageAt: 1 }))?.title).toMatch(
      /Disconnected .* Prices may be stale/,
    );
    expect(connectionNotice(connection({ state: 'connecting', lastMessageAt: 1 }))?.retryAt).toBeNull();
  });
});

describe('retryCountdown', () => {
  it('counts down in whole seconds, then reads "now" in the last second', () => {
    expect(retryCountdown(5_000, 1_000)).toBe('Retrying in 4s');
    expect(retryCountdown(5_000, 300)).toBe('Retrying in 4s');
    expect(retryCountdown(5_000, 3_500)).toBe('Retrying in 1s');
    expect(retryCountdown(5_000, 4_500)).toBe('Retrying now');
    expect(retryCountdown(5_000, 6_000)).toBe('Retrying now');
  });
});

it('names the Aperture server when the connection to it is lost, not the market feed behind it', () => {
  const lost = {
    ...INITIAL_CONNECTION,
    simulated: false,
    feedName: 'Alpaca IEX',
    state: 'reconnecting',
  } as const;
  expect(connectionNotice(lost)?.title).toBe('Connection to Aperture server lost. Prices may be stale.');
});
