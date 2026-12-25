import type { FastifyBaseLogger } from 'fastify';
import { describeDatabaseError } from '../db/errors.js';
import { withTimeout } from './withTimeout.js';

/** The database normally answers in milliseconds, so this long means it is down or frozen. */
const READ_TIMEOUT_MS = 3_000;

/**
 * Wraps a database read of symbols that prices and news follow. When a read fails or takes too long, the
 * symbols from the last good one are returned, so both keep working while the database is down. Never
 * rejects; each outage is logged once.
 */
export function lastKnownSymbols(
  name: string,
  read: () => Promise<readonly string[]>,
  log: Pick<FastifyBaseLogger, 'info' | 'warn'>,
  timeoutMs = READ_TIMEOUT_MS,
): () => Promise<readonly string[]> {
  let known: readonly string[] = [];
  let failing = false;
  return async () => {
    try {
      known = await withTimeout(read(), timeoutMs);
      if (failing) log.info(`Reading ${name} works again`);
      failing = false;
    } catch (error) {
      if (!failing) {
        log.warn(
          { reason: describeDatabaseError(error) },
          `Could not read ${name}; using the last known symbols`,
        );
      }
      failing = true;
    }
    return known;
  };
}
