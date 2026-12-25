const MAX_RELOADS = 3;
const PERIOD_MS = 60_000;

/**
 * Answers whether a crashed window may reload by itself: at most three times a minute, so a page that
 * crashes on every load doesn't reload forever.
 */
export function createReloadLimit(now: () => number = Date.now): () => boolean {
  let reloads: number[] = [];
  return () => {
    const at = now();
    reloads = reloads.filter((time) => at - time < PERIOD_MS);
    if (reloads.length >= MAX_RELOADS) return false;
    reloads.push(at);
    return true;
  };
}
