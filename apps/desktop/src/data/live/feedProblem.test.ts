import type { FeedChannelStatus, MarketDataStatus } from '@aperture/shared/marketData';
import { expect, it } from 'vitest';
import { feedProblem } from './feedProblem';

const channel = (state: FeedChannelStatus['state']): FeedChannelStatus => ({
  state,
  reconnectAttempt: 0,
  error: null,
  lastMessageAt: null,
  streamed: [],
});
const status = (patch: Partial<MarketDataStatus>): MarketDataStatus => ({
  configured: true,
  feedName: 'Alpaca IEX',
  delayed: false,
  stocks: channel('connected'),
  crypto: channel('connected'),
  polled: [],
  lastPollAt: null,
  pollError: null,
  ...patch,
});

it.each([
  ['nothing is wrong', {}, null],
  ['a channel has nothing to stream', { crypto: channel('idle') }, null],
  ['keys are missing', { configured: false, pollError: 'x' }, /no market data keys/],
  ['polling fails', { pollError: 'Rate limited.', stocks: channel('disconnected') }, /Rate limited\.$/],
  ['the stock stream is down', { stocks: channel('reconnecting') }, /^Live stock prices/],
  ['the crypto stream is down', { crypto: channel('disconnected') }, /^Live crypto prices/],
  ['both are down', { stocks: channel('reconnecting'), crypto: channel('disconnected') }, /^Live prices/],
])('when %s', (_name, patch, expected) => {
  const problem = feedProblem(status(patch));
  if (expected === null) expect(problem).toBeNull();
  else expect(problem).toMatch(expected);
});
