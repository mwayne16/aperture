import { MAX_REALTIME_MESSAGE_BYTES, REALTIME_PATH } from '@aperture/shared/realtime';
import fastifyWebsocket from '@fastify/websocket';
import type { FastifyInstance } from 'fastify';
import type { RealtimeHub } from './realtimeHub.js';

/**
 * The realtime WebSocket at `REALTIME_PATH`. The server's origin policy refuses other web pages before the
 * upgrade. Messages larger than `MAX_REALTIME_MESSAGE_BYTES` close the connection.
 */
export function registerRealtimeRoutes(app: FastifyInstance, hub: RealtimeHub): void {
  void app.register(fastifyWebsocket, { options: { maxPayload: MAX_REALTIME_MESSAGE_BYTES } });
  // ** The route needs the plugin loaded first; registering it as a plugin of its own queues it after.
  void app.register((instance, _options, done) => {
    instance.get(REALTIME_PATH, { websocket: true }, (socket) => {
      hub.attach(socket);
    });
    done();
  });
}
