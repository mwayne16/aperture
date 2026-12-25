import { describe, expect, it } from 'vitest';
import { planSubscriptions, type Demand } from './streamPlan.js';

const NOTHING: Demand = { watchlist: [], focus: [], alerts: [], viewed: [] };
const FREE_PLAN = { stocks: 30, crypto: 30 };
const symbols = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${String(i)}`);

describe('planSubscriptions', () => {
  it('streams the watchlist, then the open page with its bid and ask, alerts and the rest, and polls what does not fit', () => {
    const plan = planSubscriptions(
      { watchlist: ['W1', 'ETH/USD'], focus: ['FOCUS'], alerts: ['ALERT', 'BTC/USD'], viewed: ['V1', 'V2'] },
      { stocks: 5, crypto: 30 },
    );
    expect(plan).toEqual({
      streamed: {
        stocks: { trades: ['W1', 'FOCUS', 'ALERT', 'V1'], quotes: ['FOCUS'] },
        crypto: { trades: ['ETH/USD', 'BTC/USD'], quotes: [] },
      },
      polled: ['V2'],
    });
  });

  it('counts each symbol once, at its highest priority', () => {
    const plan = planSubscriptions(
      { watchlist: ['MSFT'], focus: ['AAPL', 'MSFT'], alerts: ['AAPL', 'MSFT'], viewed: ['MSFT'] },
      FREE_PLAN,
    );
    expect(plan.streamed.stocks).toEqual({ trades: ['MSFT', 'AAPL'], quotes: ['AAPL', 'MSFT'] });
  });

  it('streams every row of a full watchlist, which leaves no room for anything else', () => {
    const watchlist = symbols('W', 30);
    const plan = planSubscriptions(
      { watchlist, focus: ['W0', 'F0'], alerts: ['A0', 'W3'], viewed: ['V0'] },
      FREE_PLAN,
    );
    expect(plan.streamed.stocks).toEqual({ trades: watchlist, quotes: [] });
    expect(plan.polled).toEqual(['F0', 'A0', 'V0']);
  });

  it('counts trades and bid and ask together against the limit', () => {
    const plan = planSubscriptions(
      { ...NOTHING, watchlist: symbols('W', 27), focus: ['F0', 'F1'], alerts: ['A0'] },
      FREE_PLAN,
    );
    expect(plan.streamed.stocks.trades).toHaveLength(29);
    expect(plan.streamed.stocks.quotes).toEqual(['F0']);
    expect(plan.polled).toEqual(['A0']);
  });

  it('streams everything when a stream has no limit', () => {
    const plan = planSubscriptions(
      { ...NOTHING, watchlist: symbols('S', 50), focus: ['S0'] },
      { stocks: null, crypto: null },
    );
    expect(plan.streamed.stocks.trades).toHaveLength(50);
    expect([plan.streamed.stocks.quotes, plan.polled]).toEqual([['S0'], []]);
  });
});
