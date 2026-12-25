import type { FeedChannelStatus, MarketDataStatus } from '@aperture/shared/marketData';

const interrupted = (channel: FeedChannelStatus) =>
  channel.state === 'reconnecting' || channel.state === 'disconnected';

/**
 * What is wrong with the server's market data while the app is connected to it, in one sentence, or null
 * when prices arrive as they should. The most serious problem wins.
 */
export function feedProblem(status: MarketDataStatus): string | null {
  if (!status.configured) return 'The server has no market data keys yet. See "Market data" in the README.';
  if (status.pollError !== null) return `Some prices can't be refreshed. ${status.pollError}`;
  const stocks = interrupted(status.stocks);
  const crypto = interrupted(status.crypto);
  if (!stocks && !crypto) return null;
  const which = stocks && crypto ? 'Live' : stocks ? 'Live stock' : 'Live crypto';
  return `${which} prices are interrupted, so they refresh every 15 seconds.`;
}
