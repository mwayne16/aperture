import { expect, it } from 'vitest';
import { createReloadLimit } from './crashRecovery';

it('allows three reloads a minute, then more once the minute has passed', () => {
  let now = 0;
  const mayReload = createReloadLimit(() => now);
  const crash = (at: number) => {
    now = at;
    return mayReload();
  };
  expect([crash(0), crash(10_000), crash(20_000)]).toEqual([true, true, true]);
  expect(crash(30_000)).toBe(false);
  expect(crash(60_000)).toBe(true);
  expect(crash(65_000)).toBe(false);
});
