/** Something took longer than it may. */
export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`No answer within ${String(ms)} ms`);
    this.name = 'TimeoutError';
  }
}

/**
 * Rejects with a TimeoutError when `work` hasn't finished within `ms`, so a frozen database or cache can't
 * hold up its caller. The work itself isn't cancelled; whatever it returns later is ignored.
 */
export async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new TimeoutError(ms));
    }, ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
