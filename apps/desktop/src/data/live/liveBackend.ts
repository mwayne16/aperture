import { REALTIME_PATH } from '@aperture/shared/realtime';
import type { Backend } from '../backend';
import { createHttpApi } from './httpApi';
import { createRealtimeClient } from './realtimeClient';

/** The Aperture server at `serverUrl`, e.g. "http://127.0.0.1:4100". */
export function createLiveBackend(serverUrl: string): Backend {
  const realtimeUrl = new URL(REALTIME_PATH, serverUrl);
  realtimeUrl.protocol = 'ws:';
  return {
    api: createHttpApi(serverUrl),
    realtime: createRealtimeClient(realtimeUrl.href),
    reset: () => undefined,
  };
}
