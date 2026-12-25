import type { DataSource, EntityManager } from 'typeorm';
import { TimeoutError } from '../resilience/withTimeout.js';

/**
 * Runs a change in a transaction, and undoes it when it took longer than `limitMs`, e.g. because the database
 * was frozen. By then the app has been told that the change failed, so it must not be saved after all.
 */
export function saveInTime<T>(
  dataSource: DataSource,
  limitMs: number,
  change: (manager: EntityManager) => Promise<T>,
): Promise<T> {
  const started = performance.now();
  return dataSource.transaction(async (manager) => {
    const result = await change(manager);
    if (performance.now() - started > limitMs) throw new TimeoutError(limitMs);
    return result;
  });
}
