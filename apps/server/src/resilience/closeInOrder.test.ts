import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeInOrder } from './closeInOrder.js';

let warnings: string[];
const log = { warn: (...args: unknown[]) => warnings.push(String(args.at(-1))) } as never;

beforeEach(() => {
  warnings = [];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it('runs every step in order', async () => {
  const closed: string[] = [];
  const step = (name: string) => async () => {
    await Promise.resolve();
    closed.push(name);
  };
  expect(await closeInOrder([step('app'), step('database')], { limitMs: 1_000, log })).toBe(true);
  expect(closed).toEqual(['app', 'database']);
  expect(vi.getTimerCount()).toBe(0);
});

it('still runs the later steps after a failure, and reports it', async () => {
  const last = vi.fn();
  const failing = () => Promise.reject(new Error('socket closed'));
  expect(await closeInOrder([failing, last], { limitMs: 1_000, log })).toBe(false);
  expect(last).toHaveBeenCalledOnce();
  expect(warnings).toEqual(['A connection did not close cleanly']);
});

it('gives up once the time is over', async () => {
  const result = closeInOrder([() => new Promise(() => undefined)], { limitMs: 1_000, log });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await result).toBe(false);
  expect(warnings).toEqual(['Some connections did not close in time; stopping anyway']);
});
