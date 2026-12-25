import type { MarketApi } from './api';
import type { RealtimeClient } from './realtime';

/** Where the app's data comes from: the Aperture server, or the demo's simulation of it. */
export interface Backend {
  api: MarketApi;
  realtime: RealtimeClient;
  /** Restores the demo's seeded data. The server has none, so there it does nothing. */
  reset(): void;
}
