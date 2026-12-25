import type { FastifyBaseLogger } from 'fastify';
import { withTimeout } from './withTimeout.js';

interface CloseOptions {
  /** The most time all steps together may take. */
  limitMs: number;
  log: Pick<FastifyBaseLogger, 'warn'>;
}

/**
 * Runs the steps in order, each even if an earlier one failed. Resolves to true when everything closed
 * cleanly, and to false after a failure or once the time is up, so a frozen connection can't keep the
 * process from stopping.
 */
export async function closeInOrder(
  steps: readonly (() => unknown)[],
  { limitMs, log }: CloseOptions,
): Promise<boolean> {
  let clean = true;
  const closeAll = async () => {
    for (const close of steps) {
      try {
        await close();
      } catch (error) {
        clean = false;
        log.warn(
          { reason: error instanceof Error ? error.message : String(error) },
          'A connection did not close cleanly',
        );
      }
    }
  };
  try {
    await withTimeout(closeAll(), limitMs);
    return clean;
  } catch {
    log.warn('Some connections did not close in time; stopping anyway');
    return false;
  }
}
