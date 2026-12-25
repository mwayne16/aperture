import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lastKnownSymbols } from './lastKnown.js';

let logged: string[];
const write = (...args: unknown[]) => logged.push(String(args.at(-1)));
const log = { info: write, warn: write } as never;

beforeEach(() => {
  logged = [];
});

afterEach(() => {
  vi.useRealTimers();
});

it('returns the last good symbols while reads fail, and logs the outage once', async () => {
  const read = vi.fn<() => Promise<string[]>>();
  const symbols = lastKnownSymbols('the watchlist', read, log);
  read.mockResolvedValueOnce(['AAPL']);
  expect(await symbols()).toEqual(['AAPL']);

  read.mockRejectedValue(new Error('connect ECONNREFUSED'));
  expect(await symbols()).toEqual(['AAPL']);
  expect(await symbols()).toEqual(['AAPL']);
  expect(logged).toEqual(['Could not read the watchlist; using the last known symbols']);

  read.mockResolvedValue(['MSFT']);
  expect(await symbols()).toEqual(['MSFT']);
  expect(logged.at(-1)).toBe('Reading the watchlist works again');
});

it('does not wait for a read that never answers', async () => {
  vi.useFakeTimers();
  const symbols = lastKnownSymbols('the alerts', () => new Promise(() => undefined), log, 500);
  const result = symbols();
  await vi.advanceTimersByTimeAsync(500);
  expect(await result).toEqual([]);
});
